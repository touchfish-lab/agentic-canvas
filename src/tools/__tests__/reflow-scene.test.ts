import { describe, expect, it } from 'vitest'
import { createCanvasStore } from '../../canvas/store'
import { createBuiltinToolRegistry } from '../builtin'
import type { ToolExecutionContext, ToolStorePort } from '../registry'
import { createTempIdScope } from '../temp-id'
import type { ToolCall } from '../protocol'
import {
  buildConnectorElement,
  buildShapeElement,
} from '../../canvas/interactions/userTransactions'

const sceneInput = {
  template: 'timeline',
  title: '林李大战',
  subtitle: '林丹 × 李宗伟',
  timelineLabel: '对决时间轴',
  events: [
    { year: '2004', detail: '首次交手。' },
    { year: '2008', detail: '林丹夺冠。' },
    { year: '2012', detail: '林丹卫冕。' },
  ],
  specs: [{ label: '总交手', value: '40 次' }],
}

function setup(): {
  registry: ReturnType<typeof createBuiltinToolRegistry>
  store: ReturnType<typeof createCanvasStore>
  ctx: ToolExecutionContext
} {
  const store = createCanvasStore()
  const port: ToolStorePort = {
    apply: (transaction) => store.applyTransaction(transaction),
    getDocument: () => store.getDocument(),
  }
  return {
    registry: createBuiltinToolRegistry(),
    store,
    ctx: {
      actorId: 'agent-scene',
      episode: 'ep-scene',
      store: port,
      tempIds: createTempIdScope(
        (() => {
          let n = 0
          return () => `id-${++n}`
        })(),
      ),
    },
  }
}

const call = (name: string, input: Record<string, unknown>, id = name): ToolCall => ({
  callId: id,
  toolName: name,
  input,
})

describe('reflow_scene', () => {
  it('保留 sceneId, 按 spec 重建子元素并只留一个场景句柄', async () => {
    const { registry, store, ctx } = setup()
    const created = await registry.execute(call('create_scene', sceneInput), ctx)
    expect(created.ok).toBe(true)
    const doc = store.getDocument()
    const scene = Object.values(doc.elements).find((element) => element.type === 'scene')
    if (scene?.type !== 'scene') throw new Error('missing scene')
    const oldChildren = Object.values(doc.elements).filter(
      (element) => element.sceneId === scene.id,
    )
    expect(oldChildren.length).toBeGreaterThan(10)

    const reflowed = await registry.execute(
      call('reflow_scene', { sceneId: scene.id }, 'reflow-1'),
      ctx,
    )
    expect(reflowed.ok).toBe(true)
    if (!reflowed.ok) throw new Error(reflowed.message)
    const after = store.getDocument()
    const scenes = Object.values(after.elements).filter((element) => element.type === 'scene')
    expect(scenes).toHaveLength(1)
    expect(after.elements[scene.id]).toBeDefined()
    const newChildren = Object.values(after.elements).filter(
      (element) => element.sceneId === scene.id,
    )
    expect(newChildren.length).toBeGreaterThan(10)
    expect(
      newChildren.some((element) => element.type === 'connector' || element.type === 'shape'),
    ).toBe(true)
    expect(
      newChildren.some(
        (element) => element.type === 'text' && (element as { text: string }).text === '对决时间轴',
      ),
    ).toBe(true)
    expect(
      Object.values(after.elements).filter((element) => element.sceneId === scene.id).length,
    ).toBe(newChildren.length)
  })

  it('先更新 scene.spec, 再 reflow 会改写场景内容', async () => {
    const { registry, store, ctx } = setup()
    const created = await registry.execute(call('create_scene', sceneInput), ctx)
    expect(created.ok).toBe(true)
    const scene = Object.values(store.getDocument().elements).find(
      (element) => element.type === 'scene',
    )
    if (scene?.type !== 'scene') throw new Error('missing scene')

    const updated = await registry.execute(
      call(
        'update_elements',
        {
          updates: [
            {
              elementId: scene.id,
              spec: {
                ...sceneInput,
                title: '林李大战 · 新版',
                events: [
                  { year: '2004', detail: '首次交手。' },
                  { year: '2008', detail: '北京奥运决赛。' },
                  { year: '2012', detail: '伦敦卫冕。' },
                  { year: '2016', detail: '里约半决赛。' },
                  { year: '2018', detail: '全英第 40 次交手。' },
                ],
              },
              title: '林李大战 · 新版',
            },
          ],
        },
        'update-scene',
      ),
      ctx,
    )
    expect(updated.ok).toBe(true)
    const reflowed = await registry.execute(
      call('reflow_scene', { sceneId: scene.id }, 'reflow-2'),
      ctx,
    )
    expect(reflowed.ok).toBe(true)
    if (!reflowed.ok) throw new Error(reflowed.message)
    const texts = Object.values(store.getDocument().elements)
      .filter((element) => element.sceneId === scene.id && element.type === 'text')
      .map((element) => (element as { text: string }).text)
    expect(texts).toContain('林李大战 · 新版')
    expect(texts).toContain('2018')
  })

  it('重排不会级联删除引用场景子节点的外部连线', async () => {
    const { registry, store, ctx } = setup()
    const created = await registry.execute(call('create_scene', sceneInput), ctx)
    expect(created.ok).toBe(true)
    const scene = Object.values(store.getDocument().elements).find(
      (element) => element.type === 'scene',
    )
    if (scene?.type !== 'scene') throw new Error('missing scene')
    const child = Object.values(store.getDocument().elements).find(
      (element) => element.sceneId === scene.id && element.type === 'shape',
    )
    if (!child || child.type !== 'shape') throw new Error('missing scene child')
    const outside = buildShapeElement({ x: 2200, y: 400 }, 'rectangle', 'outside-node')
    const externalEdge = {
      ...buildConnectorElement(child, outside, 'auto', 'auto'),
      id: 'external-edge',
    }
    store.applyTransaction({
      id: 'external-link',
      origin: 'user',
      actorId: 'user',
      episode: 'external-link',
      hlc: { physical: Date.now(), counter: 1 },
      operations: [
        { kind: 'create', element: outside },
        { kind: 'create', element: externalEdge },
      ],
    })
    const before = store.getDocument()
    const result = await registry.execute(
      call('reflow_scene', { sceneId: scene.id }, 'guard-external-edge'),
      ctx,
    )
    expect(result).toMatchObject({ ok: false, code: 'invalid_params' })
    expect(store.getDocument()).toBe(before)
    expect(
      Object.values(before.elements).some(
        (element) => element.type === 'connector' && element.fromId === child.id,
      ),
    ).toBe(true)
  })

  it('组织树调岗保留原外部端点，重名与移除都整笔拒绝', async () => {
    const { registry, store, ctx } = setup()
    const team = { label: '增长团队' }
    const tree = {
      template: 'mindmap',
      layout: 'tree',
      title: '组织',
      root: 'CEO',
      branches: [{ label: 'CTO', children: [team] }, { label: 'CPO' }],
    }
    const created = await registry.execute(call('create_scene', tree), ctx)
    expect(created.ok).toBe(true)
    const scene = Object.values(store.getDocument().elements).find(
      (element) => element.type === 'scene',
    )
    if (scene?.type !== 'scene') throw new Error('missing scene')
    const child = Object.values(store.getDocument().elements).find(
      (element) =>
        element.sceneId === scene.id && element.type === 'shape' && element.text === team.label,
    )
    if (!child || child.type !== 'shape') throw new Error('missing scene child')
    const outside = buildShapeElement({ x: 2200, y: 400 }, 'rectangle', 'outside-node')
    const externalEdge = {
      ...buildConnectorElement(child, outside, 'auto', 'auto'),
      id: 'external-edge',
    }
    store.applyTransaction({
      id: 'external-link',
      origin: 'user',
      actorId: 'user',
      episode: 'external-link',
      hlc: { physical: Date.now(), counter: 1 },
      operations: [
        { kind: 'create', element: outside },
        { kind: 'create', element: externalEdge },
      ],
    })
    const moved = { ...tree, branches: [{ label: 'CTO' }, { label: 'CPO', children: [team] }] }
    const reflow = (spec: typeof moved) => call('reflow_scene', { sceneId: scene.id, spec }, 'move')
    expect((await registry.execute(reflow(moved), ctx)).ok).toBe(true)
    const before = store.getDocument()
    expect(before.elements[externalEdge.id]).toEqual(externalEdge)
    expect(before.elements[child.id]?.position).not.toEqual(child.position)
    for (const branches of [
      [{ label: 'CTO' }, { label: 'CPO' }],
      [team, team],
    ]) {
      const request = reflow({ ...tree, branches })
      expect((await registry.dryRun(request, ctx)).kind).toBe('error')
      expect((await registry.execute(request, ctx)).ok).toBe(false)
      expect(store.getDocument()).toBe(before)
    }
  })

  it('reflow_scene 可直接带 spec 原子更新并重排', async () => {
    const { registry, store, ctx } = setup()
    const created = await registry.execute(call('create_scene', sceneInput), ctx)
    expect(created.ok).toBe(true)
    const scene = Object.values(store.getDocument().elements).find(
      (element) => element.type === 'scene',
    )
    if (scene?.type !== 'scene') throw new Error('missing scene')
    const nextSpec = {
      ...sceneInput,
      title: '林李大战 · 编辑版',
      events: [
        ...sceneInput.events,
        { year: '2016', detail: '里约半决赛。' },
        { year: '2018', detail: '全英第 40 次交手。' },
      ],
    }
    const result = await registry.execute(
      call('reflow_scene', { sceneId: scene.id, spec: nextSpec }, 'atomic-reflow'),
      ctx,
    )
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error(result.message)
    expect(result.transaction?.operations.filter((op) => op.kind === 'update')).toHaveLength(1)
    const after = store.getDocument().elements[scene.id]
    if (after?.type !== 'scene') throw new Error('scene gone')
    expect(after.title).toBe('林李大战 · 编辑版')
    expect(after.spec).toMatchObject({ title: '林李大战 · 编辑版' })
    expect(
      Object.values(store.getDocument().elements)
        .filter((element) => element.sceneId === scene.id && element.type === 'text')
        .some((element) => (element as { text: string }).text.includes('2018')),
    ).toBe(true)
  })

  it('update_elements 写入非法 scene.spec 时拒绝且 store 不变', async () => {
    const { registry, store, ctx } = setup()
    const created = await registry.execute(call('create_scene', sceneInput), ctx)
    expect(created.ok).toBe(true)
    const scene = Object.values(store.getDocument().elements).find(
      (element) => element.type === 'scene',
    )
    if (scene?.type !== 'scene') throw new Error('missing scene')
    const before = store.getDocument()
    const result = await registry.execute(
      call(
        'update_elements',
        {
          updates: [{ elementId: scene.id, spec: { template: 'timeline', title: '', events: [] } }],
        },
        'bad-scene-spec',
      ),
      ctx,
    )
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.code).toBe('invalid_params')
    expect(store.getDocument()).toBe(before)
  })

  it('reflow_scene 传入已下线海报模板时拒绝且 store 不变', async () => {
    const { registry, store, ctx } = setup()
    const created = await registry.execute(call('create_scene', sceneInput), ctx)
    expect(created.ok).toBe(true)
    const scene = Object.values(store.getDocument().elements).find(
      (element) => element.type === 'scene',
    )
    if (scene?.type !== 'scene') throw new Error('missing scene')
    const before = store.getDocument()
    const result = await registry.execute(
      call(
        'reflow_scene',
        {
          sceneId: scene.id,
          spec: { template: 'editorial-poster', title: '海报测试' },
        },
        'reflow-retired',
      ),
      ctx,
    )
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.code).toBe('invalid_params')
    expect(store.getDocument()).toBe(before)
  })

  it('删除 scene 级联删除子元素, 悬挂 sceneId 被不变量拒绝', async () => {
    const { registry, store, ctx } = setup()
    const created = await registry.execute(call('create_scene', sceneInput), ctx)
    expect(created.ok).toBe(true)
    const scene = Object.values(store.getDocument().elements).find(
      (element) => element.type === 'scene',
    )
    if (scene?.type !== 'scene') throw new Error('missing scene')
    const children = Object.values(store.getDocument().elements).filter(
      (element) => element.sceneId === scene.id,
    )
    expect(children.length).toBeGreaterThan(0)

    store.applyTransaction({
      id: 'delete-scene',
      origin: 'user',
      actorId: 'user-local',
      episode: 'ep-delete-scene',
      hlc: { physical: Date.now(), counter: 1 },
      operations: [{ kind: 'delete', elementId: scene.id }],
    })
    expect(store.getDocument().elements[scene.id]).toBeUndefined()
    for (const child of children) {
      expect(store.getDocument().elements[child.id]).toBeUndefined()
    }

    const orphan = {
      ...children[0]!,
      id: 'orphan-child',
      sceneId: 'missing-scene',
    }
    expect(() =>
      store.reset({
        ...store.getDocument(),
        elements: { [orphan.id]: orphan },
      }),
    ).toThrow(/场景悬挂引用/)
  })

  it('不存在的 sceneId 返回 invalid_params, store 不变', async () => {
    const { registry, store, ctx } = setup()
    const before = store.getDocument()
    const result = await registry.execute(call('reflow_scene', { sceneId: 'missing' }), ctx)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.code).toBe('invalid_params')
    expect(store.getDocument()).toBe(before)
  })
})
