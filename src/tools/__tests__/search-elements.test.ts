import { describe, expect, it } from 'vitest'
import { createCanvasStore } from '../../canvas/store'
import { createBuiltinToolRegistry } from '../builtin'
import type { ToolExecutionContext, ToolStorePort } from '../registry'
import { createTempIdScope } from '../temp-id'
import type { CanvasElement } from '../../shared/element'

function setup(): {
  registry: ReturnType<typeof createBuiltinToolRegistry>
  ctx: ToolExecutionContext
} {
  const store = createCanvasStore()
  const elements: CanvasElement[] = [
    {
      id: 'el-title',
      type: 'text',
      position: { x: 0, y: 0 },
      size: { width: 200, height: 40 },
      text: '林李大战 2008 北京奥运决赛',
      style: {},
    },
    {
      id: 'el-scene',
      type: 'scene',
      template: 'timeline',
      title: '对决时间轴',
      spec: {
        template: 'timeline',
        title: '对决时间轴',
        events: [{ year: '2012', detail: '伦敦卫冕' }],
      },
      position: { x: 0, y: 100 },
      size: { width: 100, height: 100 },
      style: {},
    },
  ]
  store.applyTransaction({
    id: 'tx-search',
    origin: 'user',
    actorId: 'user',
    episode: 'ep-search',
    hlc: { physical: Date.now(), counter: 1 },
    operations: elements.map((element) => ({ kind: 'create', element })),
  })
  const port: ToolStorePort = {
    apply: (transaction) => store.applyTransaction(transaction),
    getDocument: () => store.getDocument(),
  }
  return {
    registry: createBuiltinToolRegistry(),
    ctx: {
      actorId: 'agent-search',
      episode: 'ep-search',
      store: port,
      tempIds: createTempIdScope(() => 'id'),
    },
  }
}

const call = (query: string, limit?: number) => ({
  callId: 'search-1',
  toolName: 'search_elements',
  input: { query, ...(limit === undefined ? {} : { limit }) },
})

describe('search_elements', () => {
  it('检索文本和 scene spec, 返回真实 ID 且不写事务', async () => {
    const { registry, ctx } = setup()
    const result = await registry.execute(call('伦敦'), ctx)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.affectedIds).toEqual(['el-scene'])
    expect(result.transaction).toBeUndefined()
    const output = result.output as { matches: { id: string }[]; total: number }
    expect(output.matches[0]?.id).toBe('el-scene')
    expect(output.total).toBe(1)
  })

  it('多关键词 AND 匹配, 无命中返回空数组', async () => {
    const { registry, ctx } = setup()
    const hit = await registry.execute(call('林李 北京'), ctx)
    expect(hit.ok).toBe(true)
    if (hit.ok) expect(hit.affectedIds).toEqual(['el-title'])
    const miss = await registry.execute(call('不存在的词'), ctx)
    expect(miss.ok).toBe(true)
    if (miss.ok) expect(miss.affectedIds).toEqual([])
  })

  it('空 query / 非法 limit 拒绝', async () => {
    const { registry, ctx } = setup()
    const empty = await registry.execute(call(''), ctx)
    expect(empty.ok).toBe(false)
    const bad = await registry.execute(call('林李', 99), ctx)
    expect(bad.ok).toBe(false)
    if (!bad.ok) expect(bad.path).toBe('/limit')
  })
})
