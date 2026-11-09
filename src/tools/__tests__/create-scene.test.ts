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

  it('product-poster 把图片元素和价格写入一条事务', async () => {
    const { registry, store, ctx } = setup()
    const poster = {
      ...input,
      template: 'product-poster',
      price: '¥ 599',
      image: { url: 'https://example.com/racket.webp', alt: '球拍' },
    }
    const result = await registry.execute(call(poster), ctx)
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error(result.message)
    const elements = Object.values(store.getDocument().elements)
    const image = elements.find((element) => element.type === 'image')
    expect(image).toMatchObject({
      type: 'image',
      src: 'https://example.com/racket.webp',
      alt: '球拍',
    })
    expect(elements.some((element) => element.type === 'connector')).toBe(false)
  })

  it('product-poster 没有真实主图时拒绝, 不生成等待占位卡', async () => {
    const { registry, ctx } = setup()
    const withoutImage = {
      ...input,
      template: 'product-poster',
    }
    const result = await registry.execute(call(withoutImage), ctx)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.path).toBe('/image')
      expect(result.message).toContain('editorial-poster')
    }
  })

  it('editorial-poster 使用真实照片全幅布局, 不生成占位卡', async () => {
    const { registry, store, ctx } = setup()
    const poster = {
      template: 'editorial-poster',
      kicker: 'S16 全球总决赛 · 半决赛',
      title: '打破宿命',
      subtitle: 'BLG 3:1 T1 · 队史首次晋级世界赛决赛',
      badge: 'BLG 3 : 1 T1',
      image: { url: 'https://cdn.example.com/blg-team.jpg', alt: 'BLG 赛后合影' },
      highlights: ['终结 13 年魔咒', '一穿三淘汰 LCK 三支队伍'],
      stats: [
        { label: '赛果', value: 'BLG 3:1 T1' },
        { label: '赛事', value: 'S16 半决赛' },
      ],
      footer: '图源：赛事官方返图',
    }
    const result = await registry.execute(call(poster), ctx)
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error(result.message)
    const elements = Object.values(store.getDocument().elements)
    const image = elements.find((element) => element.type === 'image')
    expect(image).toMatchObject({
      src: 'https://cdn.example.com/blg-team.jpg',
      position: { x: 40, y: 40 },
      size: { width: 1120, height: 720 },
    })
    const texts = elements
      .filter((element) => element.type === 'text')
      .map((element) => (element as { text: string }).text)
    expect(texts).toContain('打破宿命')
    expect(texts.some((text) => text.includes('等待') || text.includes('产品主图'))).toBe(false)
    expect(
      elements.some(
        (element) =>
          element.type === 'shape' && (element as { text?: string }).text === 'BLG 3 : 1 T1',
      ),
    ).toBe(true)
  })

  it('editorial-poster 没有真实照片时仍生成排版草稿并标注无图', async () => {
    const { registry, store, ctx } = setup()
    const result = await registry.execute(
      call({
        template: 'editorial-poster',
        title: '破咒者',
        kicker: 'S16 半决赛',
        highlights: ['终结 13 年魔咒'],
      }),
      ctx,
    )
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error(result.message)
    const elements = Object.values(store.getDocument().elements)
    expect(elements.some((element) => element.type === 'image')).toBe(false)
    expect(
      elements.some(
        (element) =>
          element.type === 'text' && (element as { text: string }).text.includes('暂无授权现场图'),
      ),
    ).toBe(true)
    expect(
      elements.some(
        (element) => element.type === 'text' && (element as { text: string }).text.includes('等待'),
      ),
    ).toBe(false)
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
})
