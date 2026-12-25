import Ajv from 'ajv'
import { original } from './fixtures/v3-new13'
import { describe, expect, it } from 'vitest'
import { AgentHarness } from '../../agent/harness'
import { ProviderRuntime } from '../../agent/runtime/providers/runtime'
import type { ProviderAdapter } from '../../agent/runtime/providers/types'
import { createCanvasStore } from '../../canvas/store'
import { createBuiltinToolRegistry } from '../builtin'
import type { ToolExecutionContext, ToolStorePort } from '../registry'
import { createTempIdScope } from '../temp-id'
import { validateSchema } from '../validate'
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
  const standard = new Ajv({ ownProperties: true })

  it('创建时按最终可见分支名去重，含多层字符引用的场景反复重排不改变原文', async () => {
    const { registry, store, ctx } = setup()
    const mindmap = {
      template: 'mindmap',
      title: '结构',
      root: '总览',
      branches: [{ label: 'A &amp;gt; B' }, { label: 'A > B' }],
    }
    const before = store.getDocument()
    expect((await registry.dryRun(call(mindmap), ctx)).kind).toBe('error')
    expect(await registry.execute(call(mindmap), ctx)).toMatchObject({
      ok: false,
      message: expect.stringContaining('重复'),
    })
    expect(store.getDocument()).toBe(before)
    const valid = { ...mindmap, branches: [mindmap.branches[0], { label: 'C &lt;br&gt; D' }] }
    const created = await registry.execute(call(valid), ctx)
    if (!created.ok) throw new Error(created.message)
    const scene = Object.values(store.getDocument().elements).find((el) => el.type === 'scene')!
    expect(scene.spec).toMatchObject({ branches: [{ label: 'A > B' }, { label: 'C \n D' }] })
    for (const callId of ['first', 'again']) {
      const request = { callId, toolName: 'reflow_scene', input: { sceneId: scene.id } }
      expect((await registry.dryRun(request, ctx)).kind).toBe('plan')
      const result = await registry.execute(request, ctx)
      if (!result.ok) throw new Error(result.message)
      expect(store.getDocument().elements[scene.id]).toMatchObject({ spec: scene.spec })
    }
  })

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

  it('显式续画按已有内容底边放置，预览和落盘一致', async () => {
    const { registry, store, ctx } = setup()
    expect((await registry.execute(call(input), ctx)).ok).toBe(true)
    const first = Object.values(store.getDocument().elements).find((el) => el.type === 'scene')!
    const next = call({ ...input, title: '第二张', placement: 'below' })
    const preview = await registry.dryRun(next, ctx)
    if (preview.kind !== 'plan') throw new Error('预览失败')
    const position = preview.plan.creates.find((el) => el.type === 'scene')!.data!.position
    expect((await registry.execute(next, ctx)).ok).toBe(true)
    const second = Object.values(store.getDocument().elements).find(
      (el) => el.type === 'scene' && el.id !== first.id,
    )!
    expect(second.position).toEqual(position)
    expect(second.position.y).toBeGreaterThanOrEqual(first.position.y + first.size.height + 80)
    expect((await registry.execute(call({ ...input, placement: 'invalid' }), ctx)).ok).toBe(false)
    expect(store.getSnapshot().transactions).toHaveLength(2)
  })

  it('外部连线跨过默认区域时拒绝，显式续画同时避开负坐标节点和下方标签', async () => {
    const { registry, store, ctx } = setup()
    const result = await registry.execute(
      {
        callId: 'line',
        toolName: 'create_elements',
        input: {
          elements: [
            ...[-400, 1800].map((x, i) => ({
              kind: 'shape',
              tempId: 'tmp-' + i,
              text: '端点' + i,
              position: { x, y: 180 },
              size: { width: 140, height: 80 },
            })),
            {
              kind: 'connector',
              tempId: 'tmp-line',
              fromTempId: 'tmp-0',
              toTempId: 'tmp-1',
              text: '跨区连接',
            },
            {
              kind: 'shape',
              tempId: 'tmp-low',
              text: '底部',
              position: { x: -300, y: 900 },
              size: { width: 120, height: 60 },
            },
          ],
        },
      },
      ctx,
    )
    expect(result.ok).toBe(true)
    const before = store.getDocument()
    expect((await registry.execute(call(input), ctx)).ok).toBe(false)
    expect(store.getDocument()).toBe(before)
    expect((await registry.execute(call({ ...input, placement: 'below' }), ctx)).ok).toBe(true)
    const frame = Object.values(store.getDocument().elements).find((el) => el.type === 'scene')!
    expect(frame.position.y).toBeGreaterThanOrEqual(1040)
  })

  it('已有元素与场景重叠时拒绝整场且不写入 store', async () => {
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

    const preview = await registry.dryRun(call(input), ctx)
    expect(preview.kind).toBe('error')
    const result = await registry.execute(call(input), ctx)
    expect(result).toMatchObject({ ok: false, code: 'invalid_params' })
    const after = store.getDocument()
    const oldElement = after.elements[Object.keys(before.elements)[0]!]!
    expect(oldElement).toEqual(before.elements[oldElement.id])
    expect(Object.keys(after.elements)).toEqual(Object.keys(before.elements))
    expect(store.getSnapshot().transactions).toHaveLength(1)
  })

  it('create_scene 入参 schema 声明支持的结构模板且拒绝海报入参', async () => {
    const { registry, store, ctx } = setup()
    const toolDef = registry.list().find((tool) => tool.name === 'create_scene')
    const templateProp = (
      toolDef?.inputSchema.properties as Record<string, { enum?: readonly string[] }> | undefined
    )?.template
    expect(templateProp?.enum).toEqual([
      'mindmap',
      'product-mindmap',
      'timeline',
      'gantt',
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

  it('导图和产品导图的模型参数与入口采用同一组一级上限', async () => {
    const { registry, ctx, store } = setup()
    const schema = registry.list().find((tool) => tool.name === 'create_scene')!.inputSchema
    const guidance = schema.properties.branches?.description
    expect(guidance).toMatch(/48.*不含根节点.*询问用户是否精简/)
    expect(guidance).not.toContain('不同画布')
    const branches = Array.from({ length: 9 }, (_, i) => ({ label: '分支' + i }))
    const request = call({ ...input, branches })
    const preview = await registry.dryRun(request, ctx)
    const result = await registry.execute(request, ctx)
    expect(result).toMatchObject({ ok: false, path: '/branches' })
    expect(preview).toEqual({ kind: 'error', error: result })
    expect(store.getSnapshot().transactions).toHaveLength(0)
    const regular = call({ template: 'mindmap', layout: 'tree', title: '组织树', branches })
    expect((await registry.dryRun(regular, ctx)).kind).toBe('plan')
    expect((await registry.execute(regular, ctx)).ok).toBe(true)
  })

  it('create_scene 创建带周刻度和泳道归属的甘特场景', async () => {
    const { registry, store, ctx } = setup()
    const gantt = {
      template: 'gantt',
      title: '客户端发布计划',
      weeks: 4,
      lanes: [
        {
          label: '客户端',
          tasks: [
            { label: '交互原型', start: 1, end: 2 },
            { label: '开发完成', start: 3, end: 3, milestone: true },
          ],
        },
        { label: '质量保障', tasks: [{ label: '回归测试', start: 3, end: 4 }] },
      ],
    }
    const created = await registry.execute(call(gantt), ctx)
    expect(created.ok).toBe(true)
    const scene = Object.values(store.getDocument().elements).find(
      (element) => element.type === 'scene' && element.template === 'gantt',
    )
    expect(scene?.type).toBe('scene')
    if (scene?.type === 'scene') {
      const children = Object.values(store.getDocument().elements).filter(
        (element) => element.sceneId === scene.id,
      )
      expect(children.some((element) => element.type === 'text' && element.text === 'W01')).toBe(
        true,
      )
      expect(
        children.some((element) => element.type === 'shape' && element.shapeKind === 'diamond'),
      ).toBe(true)
    }
  })

  it.each(
    ['tree', 'fishbone'].flatMap((layout) => [47, 48, 49, 51].map((count) => ({ layout, count }))),
  )('$layout 的 $count 个分支在预览与提交时使用同一预算', async ({ layout, count }) => {
    const { registry, ctx, store } = setup()
    const tool = registry.list().find((item) => item.name === 'create_scene')!
    const properties = tool.inputSchema.properties as Record<string, { description?: string }>
    expect(properties.branches?.description).toMatch(/48.*不含根节点/)
    const before = store.getDocument()
    const branches = Array.from({ length: 8 }, (_, i) => ({
      label: '分支' + i,
      children: Array.from({ length: Math.floor((count - 8 + i) / 8) }, (_, j) => ({
        label: '成员' + i + '-' + j,
      })),
    }))
    const request = call({ template: 'mindmap', layout, title: '结构', root: '总览', branches })
    const preview = await registry.dryRun(request, ctx)
    const result = await registry.execute(request, ctx)
    if (count <= 48) {
      if (preview.kind !== 'plan' || !result.ok)
        throw new Error(result.ok ? '缺少场景计划' : result.message)
      const created = Object.values(store.getDocument().elements)
      expect(created).toHaveLength(preview.plan.creates.length)
      // 鱼骨脊柱的空白关节不计入模型的分支预算，逐个核对实际落库文案。
      const actual = created.flatMap((n) => (n.type === 'shape' && n.text ? [n.text] : []))
      const expected = [
        '总览',
        ...branches.flatMap((b) => [b.label, ...b.children.map((child) => child.label)]),
      ]
      expect(actual).toHaveLength(count + 1)
      expect(actual.sort()).toEqual(expected.sort())
      expect(created.filter((n) => n.type === 'scene')).toHaveLength(1)
      expect(store.getSnapshot().transactions).toHaveLength(1)
      return
    }
    expect(result).toMatchObject({
      ok: false,
      path: count === 49 ? '/branches/7/children/5' : '/branches/7/children/3',
      message: expect.stringContaining('当前请求 ' + count + ' 个分支节点'),
    })
    if (!result.ok) expect(result.message).toContain('精简至少 ' + (count - 48))
    expect(preview).toEqual({ kind: 'error', error: result })
    expect(store.getDocument()).toBe(before)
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

  it.each([
    ['mindmap', 10, true],
    ['mindmap', 11, false],
    ['mindmap', 1, false],
    ['product-mindmap', 8, true],
    ['product-mindmap', 9, false],
    ['product-mindmap', 11, false],
  ] as const)('%s 一级数组 %i 项，预检和执行一致', async (template, count, allowed) => {
    const { registry, store, ctx } = setup()
    const branches = Array.from({ length: count }, (_, i) => ({ label: '节点' + i }))
    const request = call(
      template === 'mindmap' ? { template, title: '图', branches } : { ...input, branches },
    )
    const schema = registry.list().find((tool) => tool.name === 'create_scene')!.inputSchema
    expect(standard.validate(schema, request.input)).toBe(allowed)
    const issues = validateSchema(request.input, schema)
    expect(issues.map((issue) => issue.path)).toEqual(allowed ? [] : ['/branches'])
    if (template === 'product-mindmap' && !allowed)
      expect(issues[0]?.message).toContain('最多允许 8 项')
    const dry = await registry.dryRun(request, ctx)
    const result = await registry.execute(request, ctx)
    expect(result.ok).toBe(allowed)
    expect(store.getSnapshot().transactions).toHaveLength(allowed ? 1 : 0)
    if (!allowed) {
      expect(result).toMatchObject({ code: 'invalid_params', path: '/branches' })
      expect(dry).toEqual({ kind: 'error', error: result })
    } else expect(dry.kind).toBe('plan')
  })

  it.each([6, 7])('嵌套数组 %i 项在 schema 层按相同路径拒绝或通过', async (count) => {
    const { registry, store, ctx } = setup()
    const children = Array.from({ length: count }, (_, i) => ({ label: '节点' + i }))
    const request = call({
      template: 'mindmap',
      title: '图',
      branches: [{ label: '甲', children: [{ label: '中间', children }] }, { label: '乙' }],
    })
    const schema = registry.list().find((tool) => tool.name === 'create_scene')!.inputSchema
    expect(standard.validate(schema, request.input)).toBe(count === 6)
    expect(validateSchema(request.input, schema).map((issue) => issue.path)).toEqual(
      count === 6 ? [] : ['/branches/0/children/0/children'],
    )
    const dry = await registry.dryRun(request, ctx)
    const result = await registry.execute(request, ctx)
    expect(result.ok).toBe(count === 6)
    if (count === 7) {
      expect(result).toMatchObject({
        path: '/branches/0/children/0/children',
        message: expect.stringContaining('最多允许 6 项'),
      })
      expect(dry).toEqual({ kind: 'error', error: result })
      expect(store.getSnapshot().transactions).toHaveLength(0)
    }
  })

  it('V3新增13 原始 51 节点请求在查询后再次超限，保留真实校验结果且不执行第三次创建', async () => {
    const { registry, store, ctx } = setup()
    const input = original
    const calls: string[] = []
    const adapter: ProviderAdapter = {
      id: 'openai-compatible',
      async *stream() {
        const n = calls.length + 1
        if (n <= 4)
          yield {
            kind: 'tool-call' as const,
            call:
              n === 2
                ? { toolName: 'inspect_canvas', callId: 'read', input: {} }
                : { ...call(input), callId: 'scene-' + n },
          }
        yield { kind: 'done' as const }
      },
    }
    const harness = new AgentHarness({
      runtime: new ProviderRuntime(adapter, 'test-model', registry),
      executeTool: async (tool) => {
        calls.push(tool.toolName)
        return registry.execute(tool, ctx)
      },
    })
    const events = []
    for await (const event of harness.send('创建思维导图')) events.push(event)
    expect(calls).toEqual(['create_scene', 'inspect_canvas', 'create_scene'])
    expect(events).toContainEqual(
      expect.objectContaining({
        kind: 'tool-finished',
        result: expect.objectContaining({
          code: 'invalid_params',
          callId: 'scene-3',
          path: '/branches/4/children/2/children/0',
        }),
      }),
    )
    expect(events).toContainEqual(
      expect.objectContaining({
        kind: 'guard-triggered',
        message: expect.stringContaining('是否精简至少 2 个'),
      }),
    )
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
    expect(result).toMatchObject({
      code: 'invalid_params',
      path: nodeCount === 49 ? '/branches/9' : '/branches/7',
    })
    expect(result.message).toContain(`是否精简至少 ${nodeCount - 48} 个`)
    expect(result.message).not.toContain('不同画布')
    expect(await registry.dryRun(call(makeMindmap(nodeCount)), ctx)).toEqual({
      kind: 'error',
      error: result,
    })
    expect(store.getDocument().elements).toEqual({})
    expect(store.getSnapshot().transactions).toHaveLength(0)
  })

  it('时序图在已有其他场景的画布上支持 placement=below 与 placement=auto 续画，无需删除原场景', async () => {
    const { registry, store, ctx } = setup()
    const first = await registry.execute(call(input), ctx)
    expect(first.ok).toBe(true)
    const existingScene = Object.values(store.getDocument().elements).find(
      (el) => el.type === 'scene',
    )!
    const sequenceSpec = {
      template: 'sequence',
      title: '订单支付时序',
      participants: ['客户端', '网关', '支付服务'],
      messages: [
        { from: '客户端', to: '网关', text: '提交支付请求' },
        { from: '网关', to: '支付服务', text: '创建支付单' },
        { from: '支付服务', to: '网关', text: '返回支付链接', reply: true },
      ],
    }

    // 省略 placement 时仍按原有规则拒绝覆盖并提示使用 placement="below"
    const rejected = await registry.execute(call(sequenceSpec), ctx)
    expect(rejected).toMatchObject({ ok: false, code: 'invalid_params' })
    if (!rejected.ok) expect(rejected.message).toContain('placement="below"')

    // placement="below" 续画放到原场景下方 >= 80px，且干跑预览与实际写入完全一致
    const belowCall = call({ ...sequenceSpec, placement: 'below' })
    const preview = await registry.dryRun(belowCall, ctx)
    if (preview.kind !== 'plan') throw new Error('时序图 placement=below 预览失败')
    const previewPos = preview.plan.creates.find((el) => el.type === 'scene')!.data!.position
    const belowResult = await registry.execute(belowCall, ctx)
    if (!belowResult.ok) throw new Error(belowResult.message)
    const seqBelow = Object.values(store.getDocument().elements).find(
      (el) => el.type === 'scene' && el.id !== existingScene.id,
    )!
    expect(seqBelow.position).toEqual(previewPos)
    expect(seqBelow.position.y).toBeGreaterThanOrEqual(
      existingScene.position.y + existingScene.size.height + 80,
    )
    expect(store.getDocument().elements[existingScene.id]).toEqual(existingScene)

    // placement="auto" 同样支持为第二张时序图自动寻址不重叠区域
    const autoResult = await registry.execute(
      call({ ...sequenceSpec, title: '退款时序', placement: 'auto' }),
      ctx,
    )
    if (!autoResult.ok) throw new Error(autoResult.message)
    const scenes = Object.values(store.getDocument().elements).filter((el) => el.type === 'scene')
    expect(scenes).toHaveLength(3)
    const seqAuto = scenes.find((el) => el.title === '退款时序')!
    expect(seqAuto.position.y).toBeGreaterThanOrEqual(
      seqBelow.position.y + seqBelow.size.height + 80,
    )
  })
})
