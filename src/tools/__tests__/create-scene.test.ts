import { describe, expect, it } from 'vitest'
import { createCanvasStore } from '../../canvas/store'
import { createBuiltinToolRegistry } from '../builtin'
import type { ToolExecutionContext, ToolStorePort } from '../registry'
import { createTempIdScope } from '../temp-id'
import type { ToolCall } from '../protocol'

const input = {
  template: 'product-mindmap',
  title: '小钢炮 Pro 羽毛球拍',
  subtitle: '进攻型 · 头重杆硬',
  intro: '一支偏进攻的 4U 球拍。',
  root: '羽毛球拍',
  branches: [
    { label: '拍框', detail: '头重，甜区集中' },
    { label: '拍杆', detail: '偏硬' },
    { label: '手柄', detail: 'G5 握把' },
    { label: '重量', detail: '4U' },
  ],
  specs: [
    { label: '重量', value: '4U（约 82-86g）' },
    { label: '平衡点', value: '头重（约 295-300mm）' },
    { label: '杆硬度', value: '偏硬' },
  ],
  suitableFor: '进阶进攻型球友',
  conclusion: '后场重杀 / 平抽快攻',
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
      tempIds: createTempIdScope(() => `ignored-${Math.random()}`),
    },
  }
}

const call = (value: unknown): ToolCall => ({
  callId: 'scene-1',
  toolName: 'create_scene',
  input: value as Record<string, unknown>,
})

function makeMindmap(nodeCount: number) {
  let remainingChildren = nodeCount - 10
  return {
    template: 'mindmap',
    title: '节点预算测试',
    root: '主题',
    branches: Array.from({ length: 10 }, (_, branchIndex) => {
      const childCount = Math.min(6, Math.max(0, remainingChildren))
      remainingChildren -= childCount
      return {
        label: `分支${branchIndex + 1}`,
        ...(childCount === 0
          ? {}
          : {
              children: Array.from({ length: childCount }, (_, childIndex) => ({
                label: `分支${branchIndex + 1}子项${childIndex + 1}`,
              })),
            }),
      }
    }),
  }
}

describe('create_scene × 真实 CanvasStore', () => {
  it('dryRun 不写 store, execute 一条事务写入完整场景', async () => {
    const { registry, store, ctx } = setup()
    const plan = await registry.dryRun(call(input), ctx)
    expect(plan.kind).toBe('plan')
    if (plan.kind !== 'plan') return
    expect(plan.plan.creates.length).toBeGreaterThan(10)
    expect(Object.keys(store.getDocument().elements)).toHaveLength(0)

    const result = await registry.execute(call(input), ctx)
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error(result.message)
    const elements = Object.values(store.getDocument().elements)
    expect(elements.length).toBe(result.affectedIds.length)
    const scene = elements.find((element) => element.type === 'scene')
    expect(scene).toBeDefined()
    if (scene?.type !== 'scene') throw new Error('missing scene')
    expect(scene.spec).toMatchObject({ template: 'product-mindmap', title: input.title })
    expect(elements.filter((element) => element.type === 'connector')).toHaveLength(4)
    expect(elements.filter((element) => element.sceneId === scene.id).length).toBeGreaterThan(10)
    expect(elements.some((element) => (element as { text?: string }).text === '参数速览')).toBe(
      true,
    )
    expect(
      elements.some((element) => (element as { text?: string }).text === '4U（约 82-86g）'),
    ).toBe(true)
    expect(result.transaction?.origin).toBe('agent')
    expect(result.transaction?.episode).toBe('ep-scene')
    expect(store.getSnapshot().transactions).toHaveLength(1)
    expect(registry.list().map((tool) => tool.name)).toContain('create_scene')
  })

  it('已有元素与场景区域重叠时拒绝, 不覆盖旧内容', async () => {
    const { registry, store, ctx } = setup()
    const create = await registry.execute(
      {
        callId: 'old',
        toolName: 'create_elements',
        input: {
          elements: [
            {
              kind: 'shape',
              tempId: 'tmp-old',
              text: '旧元素',
              position: { x: 60, y: 40 },
              size: { width: 160, height: 100 },
            },
          ],
        },
      },
      ctx,
    )
    expect(create.ok).toBe(true)
    const before = store.getDocument()

    const result = await registry.execute(call(input), ctx)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.message).toContain('重叠')
    expect(store.getDocument()).toBe(before)
  })

  it('create_scene 入参 schema 的 template enum 包含五类结构模板且拒绝海报入参', async () => {
    const { registry, store, ctx } = setup()
    const toolDef = registry.list().find((tool) => tool.name === 'create_scene')
    const templateProp = (
      toolDef?.inputSchema.properties as Record<string, { enum?: readonly string[] }> | undefined
    )?.template
    expect(templateProp?.enum).toEqual([
      'mindmap',
      'product-mindmap',
      'timeline',
      'comparison-table',
      'sequence',
    ])

    const before = store.getDocument()
    for (const retiredTemplate of ['product-poster', 'editorial-poster'] as const) {
      const result = await registry.execute(call({ ...input, template: retiredTemplate }), ctx)
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.code).toBe('invalid_params')
      }
      expect(store.getDocument()).toBe(before)
    }
  })

  it('mindmap 模板无需 specs 参数卡，一条事务写入多层级思维导图', async () => {
    const { registry, store, ctx } = setup()
    const mindmapInput = {
      template: 'mindmap',
      title: '计算机网络思维导图',
      root: '计算机网络',
      branches: [
        { label: '物理与链路层', children: [{ label: '以太网帧' }, { label: 'MAC 地址' }] },
        { label: '网络层', children: [{ label: 'IPv4/IPv6' }, { label: '路由转发' }] },
        { label: '传输层', children: [{ label: 'TCP 可靠传输' }, { label: 'UDP 轻量传输' }] },
        { label: '应用层', children: [{ label: 'HTTP/HTTPS' }, { label: 'DNS 解析' }] },
      ],
    }
    const result = await registry.execute(call(mindmapInput), ctx)
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error(result.message)
    const elements = Object.values(store.getDocument().elements)
    const scene = elements.find((el) => el.type === 'scene')
    expect(scene?.type === 'scene' ? scene.template : null).toBe('mindmap')
    expect(elements.some((el) => (el as { text?: string }).text === '参数速览')).toBe(false)
    expect(elements.filter((el) => el.type === 'connector')).toHaveLength(12)
  })

  it('comparison-table 不需要 root/branches/specs, 一条事务写入表格', async () => {
    const { registry, store, ctx } = setup()
    const table = {
      template: 'comparison-table',
      title: '羽毛球拍横评',
      columns: ['名称', '价格', '特点'],
      rows: [
        ['小钢炮', '约 290', '入门'],
        ['雷霆 PRO', '约 360', '进阶'],
      ],
      note: '价格随渠道波动',
    }
    const result = await registry.execute(call(table), ctx)
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error(result.message)
    const elements = Object.values(store.getDocument().elements)
    expect(elements.length).toBeGreaterThan(10)
    expect(elements.some((element) => (element as { text?: string }).text === '雷霆 PRO')).toBe(
      true,
    )
    expect(result.transaction?.operations).toHaveLength(elements.length)
  })

  it('timeline 生成事件、亮点与参数卡', async () => {
    const { registry, store, ctx } = setup()
    const timeline = {
      template: 'timeline',
      title: '林李大战',
      subtitle: '林丹 × 李宗伟',
      badge: '28 : 12',
      timelineLabel: '对决时间轴',
      events: [
        { year: '2004', detail: '首次交手。' },
        { year: '2008', title: '北京决赛', detail: '林丹夺冠。' },
        { year: '2012', title: '伦敦决赛', detail: '林丹卫冕。' },
      ],
      highlights: ['两届奥运冠军', '第 40 次交手'],
      specs: [{ label: '总交手', value: '40 次' }],
      suitableFor: '羽毛球历史',
      conclusion: '经典对决。',
    }
    const result = await registry.execute(call(timeline), ctx)
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error(result.message)
    const elements = Object.values(store.getDocument().elements)
    expect(elements.some((element) => (element as { text?: string }).text === '对决时间轴')).toBe(
      true,
    )
    expect(
      elements.some((element) => (element as { text?: string }).text === '2008 · 北京决赛'),
    ).toBe(true)
    expect(result.transaction?.operations).toHaveLength(elements.length)
  })

  it('布局校验失败时整场拒绝, store 保持空', async () => {
    const { registry, store, ctx } = setup()
    const invalid = { ...input, branches: [] }
    const result = await registry.execute(call(invalid), ctx)
    expect(result.ok).toBe(false)
    expect(store.getDocument().elements).toEqual({})
    expect(store.getSnapshot().transactions).toHaveLength(0)
  })

  it.each([47, 48])('mindmap 请求 %i 个节点时一次写入完整导图', async (nodeCount) => {
    const { registry, store, ctx } = setup()
    const result = await registry.execute(call(makeMindmap(nodeCount)), ctx)
    if (!result.ok) throw new Error(result.message)
    expect(store.getSnapshot().transactions).toHaveLength(1)
    expect(
      Object.values(store.getDocument().elements).filter((e) => e.type === 'connector'),
    ).toHaveLength(nodeCount)
  })

  it.each([49, 51])('mindmap 请求 %i 个节点时说明上限且不写入', async (nodeCount) => {
    const { registry, store, ctx } = setup()
    const result = await registry.execute(call(makeMindmap(nodeCount)), ctx)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.message).toContain(`${nodeCount} 个`)
    expect(result.message).toContain('48 个上限')
    expect(result.message).toContain('分批创建')
    expect(store.getDocument().elements).toEqual({})
    expect(store.getSnapshot().transactions).toHaveLength(0)
  })
})
