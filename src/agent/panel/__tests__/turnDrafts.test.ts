import { describe, expect, it } from 'vitest'
import { createAppAssembly } from '../../../app/assembly'
import { createCanvasStore } from '../../../canvas/store'
import type { ToolCall } from '../../../shared/tool-protocol'
import { TurnDrafts } from '../turnDrafts'

function nodes(count: number, prefix = 'node', y = 0) {
  return Array.from({ length: count }, (_, i) => ({
    kind: 'shape',
    tempId: `tmp-${prefix}-${i}`,
    position: { x: i * 200, y },
    size: { width: 120, height: 60 },
    text: `节点 ${i}`,
  }))
}

function setup() {
  const store = createCanvasStore()
  const { panelDeps: deps } = createAppAssembly(store)
  const drafts = new TurnDrafts()
  const episode = 'ep-1'
  drafts.onEvent({ kind: 'turn-started', turnId: 'turn-1', input: '绘制流程' })
  let seq = 0
  function call(toolName: string, input: ToolCall['input']): ToolCall {
    return { callId: `call-${++seq}`, toolName, input }
  }
  async function run(name: string, input: ToolCall['input']) {
    const result = await drafts.execute(deps, call(name, input), episode, null)
    if (!result.ok) throw new Error(result.message)
    return result.affectedIds
  }
  async function inspect(elementIds: readonly string[]) {
    const deletion = call('delete_elements', { elementIds })
    const dry = await deps.dryRunTool!(deletion, episode)
    if (dry.kind === 'error') throw new Error(dry.error.message)
    const required = drafts.requiresApproval(deps, deletion, episode, dry.plan)
    return { required, deletion, plan: dry.plan }
  }
  return { store, deps, drafts, episode, run, inspect }
}

describe('本轮草稿的批量删除审批', () => {
  it('空白画布创建 10 个节点，同轮直接删除其中 5 个，重试时保护其余节点', async () => {
    const { store, deps, drafts, episode, run, inspect } = setup()
    const ids = await run('create_elements', { elements: nodes(10) })
    const { required, deletion, plan } = await inspect(ids.slice(0, 5))
    expect(required).toBe(false)
    expect((await drafts.execute(deps, deletion, episode, plan)).ok).toBe(true)
    expect(Object.keys(store.getDocument().elements).sort()).toEqual(ids.slice(5).sort())
    drafts.onEvent({ kind: 'turn-started', turnId: 'turn-2', input: '绘制流程', retry: true })
    expect((await inspect(ids.slice(5))).required).toBe(true)
  })

  it('更新历史节点仍计入阈值，混合审批保留全部目标', async () => {
    const { drafts, run, inspect } = setup()
    const old = await run('create_elements', { elements: nodes(3) })
    drafts.onEvent({ kind: 'turn-started', turnId: 'turn-2', input: '调整节点' })
    await run('update_elements', { updates: old.map((elementId) => ({ elementId, text: '更新' })) })
    const fresh = await run('create_elements', { elements: nodes(2, 'fresh', 200) })
    expect((await inspect([...old.slice(1), ...fresh])).required).toBe(false)
    const { required, plan } = await inspect([...old, ...fresh])
    expect(required).toBe(true)
    expect(plan.deletes.map(({ id }) => id)).toEqual([...old, ...fresh])
  })

  it('级联两条连线与一个节点，同轮直接执行，下一轮达到审批阈值', async () => {
    const { drafts, run, inspect } = setup()
    const ids = await run('create_elements', {
      elements: [
        ...nodes(3),
        { kind: 'connector', tempId: 'tmp-ab', fromTempId: 'tmp-node-0', toTempId: 'tmp-node-1' },
        { kind: 'connector', tempId: 'tmp-ac', fromTempId: 'tmp-node-0', toTempId: 'tmp-node-2' },
      ],
    })
    const target = ids.slice(0, 1)
    const { required, plan } = await inspect(target)
    expect(plan.deletes).toHaveLength(3)
    expect(required).toBe(false)
    drafts.onEvent({ kind: 'turn-started', turnId: 'turn-2', input: '删除起点' })
    expect((await inspect(target)).required).toBe(true)
  })

  it('场景子元素随本轮场景清理，重排历史场景后仍需审批', async () => {
    const { drafts, run, inspect, store } = setup()
    await run('create_scene', {
      template: 'timeline',
      title: '里程碑',
      events: [
        { year: '2025', detail: '设计' },
        { year: '2026', detail: '交付' },
      ],
    })
    const scene = Object.values(store.getDocument().elements).find((el) => el.type === 'scene')
    if (!scene) throw new Error('缺少场景')
    expect((await inspect([scene.id])).required).toBe(false)
    drafts.onEvent({ kind: 'turn-started', turnId: 'turn-2', input: '重新排版' })
    await run('reflow_scene', { sceneId: scene.id })
    expect((await inspect([scene.id])).required).toBe(true)
  })

  it('切换 episode、工具桥接或缺少试算时保留保护，文档变化后拒绝写入', async () => {
    const { drafts, run, inspect, store, deps, episode } = setup()
    const ids = await run('create_elements', { elements: nodes(3) })
    const { deletion, plan } = await inspect(ids)
    expect(drafts.requiresApproval(deps, deletion, 'ep-2', plan)).toBe(true)
    const other = createAppAssembly(store).panelDeps
    expect(drafts.requiresApproval(other, deletion, episode, plan)).toBe(true)
    const { runtime, onHighlight, executeTool } = deps
    const direct = { runtime, onHighlight, executeTool }
    expect(drafts.requiresApproval(direct, deletion, episode, plan)).toBe(true)
    store.reset(store.getDocument())
    const result = await drafts.execute(deps, deletion, episode, plan)
    expect(result).toMatchObject({ ok: false, message: expect.stringContaining('画布已切换') })
    expect(Object.keys(store.getDocument().elements)).toHaveLength(3)
  })

  it('上轮尚未返回的创建事务不会进入新一轮', async () => {
    const { drafts, run, inspect } = setup()
    const pending = run('create_elements', { elements: nodes(3) })
    drafts.onEvent({ kind: 'turn-started', turnId: 'turn-2', input: '检查画布' })
    expect((await inspect(await pending)).required).toBe(true)
  })
})
