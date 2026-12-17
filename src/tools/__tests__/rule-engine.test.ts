import { describe, expect, it } from 'vitest'
import { createCanvasStore } from '../../canvas/store'
import {
  createEmptyCanvasDocument,
  type CanvasDocument,
  type CanvasElement,
  type ConnectorElement,
  type ImageElement,
  type SceneElement,
  type ShapeElement,
  type TextElement,
} from '../../shared/element'
import { createBuiltinToolRegistry } from '../builtin'
import { inspectCanvasDocument } from '../insights/rule-engine'
import type { ToolExecutionContext, ToolStorePort } from '../registry'
import { createTempIdScope } from '../temp-id'

function makeShape(id: string, text: string, x: number, y: number, sceneId?: string): ShapeElement {
  return {
    id,
    type: 'shape',
    shapeKind: 'rectangle',
    position: { x, y },
    size: { width: 160, height: 80 },
    text,
    style: {},
    ...(sceneId === undefined ? {} : { sceneId }),
  }
}

function makeText(id: string, text: string, x: number, y: number, sceneId?: string): TextElement {
  return {
    id,
    type: 'text',
    position: { x, y },
    size: { width: 320, height: 60 },
    text,
    style: {},
    ...(sceneId === undefined ? {} : { sceneId }),
  }
}

function makeConnector(id: string, fromId: string, toId: string): ConnectorElement {
  return {
    id,
    type: 'connector',
    fromId,
    toId,
    position: { x: 0, y: 0 },
    size: { width: 1, height: 1 },
    style: { arrowEnd: true },
  }
}

function makeDoc(elements: readonly CanvasElement[]): CanvasDocument {
  const dict: Record<string, CanvasElement> = {}
  for (const element of elements) dict[element.id] = element
  return { ...createEmptyCanvasDocument(), elements: dict }
}

describe('inspectCanvasDocument 纯规则引擎', () => {
  it('结构连通且无异常的画布返回 100 分与空 findings', () => {
    const doc = makeDoc([
      makeShape('s1', '接收请求', 80, 160),
      makeShape('s2', '参数校验', 340, 160),
      makeShape('s3', '写入存储', 600, 160),
      makeConnector('c1', 's1', 's2'),
      makeConnector('c2', 's2', 's3'),
    ])

    const report = inspectCanvasDocument(doc)
    expect(report.score).toBe(100)
    expect(report.findings).toEqual([])
    expect(report.counts.totalVisibleNodes).toBe(3)
    expect(report.counts.connectors).toBe(2)
  })

  it('有前向路径的显式业务回边不报层级错误，没有回环或语义不明的逆向边仍报告', () => {
    const nodes = ['提出申请', '上传证据', '审核', '发放退款'].map((name, i) =>
      makeShape('s' + i, name, 40 + i * 240, 100),
    )
    const chain = [makeConnector('a', 's0', 's1'), makeConnector('b', 's1', 's2')]
    const check = (source: string, text: string) =>
      inspectCanvasDocument(
        makeDoc([...nodes, ...chain, { ...makeConnector('ret', source, 's0'), text }]),
      ).findings.filter((f) => f.kind === 'hierarchy-disorder')
    expect(check('s1', '补充证据后重新申诉')).toHaveLength(0)
    expect(check('s2', '再次校验')).toHaveLength(0)
    expect(check('s2', '')).toHaveLength(1)
    expect(check('s1', '继续')).toHaveLength(1)
    expect(check('s1', '支付成功')).toHaveLength(1)
    expect(check('s2', '验证码错误后重试')).toHaveLength(0)
    expect(check('s3', '重新申诉')).toHaveLength(1)
  })

  it('识别带补扣/解冻语义的状态机回环，同时保留普通逆序边告警', () => {
    const nodes = ['已生效', '扣款宽限期', '已冻结', '退款吊销'].map((name, index) =>
      makeShape(`state-${index}`, name, 80 + index * 220, 120),
    )
    const edges = [
      makeConnector('active-grace', 'state-0', 'state-1'),
      makeConnector('grace-active', 'state-1', 'state-0'),
      makeConnector('grace-frozen', 'state-1', 'state-2'),
      makeConnector('frozen-active', 'state-2', 'state-0'),
    ].map((edge, index) => ({
      ...edge,
      text: ['扣款失败', '补扣成功', '宽限期到期', '续费解冻成功'][index],
    }))
    const report = inspectCanvasDocument(makeDoc([...nodes, ...edges]))
    expect(report.findings.some((finding) => finding.kind === 'hierarchy-disorder')).toBe(false)

    const reverse = makeConnector('ordinary-reverse', 'state-3', 'state-0')
    expect(
      inspectCanvasDocument(makeDoc([...nodes, ...edges.slice(0, 3), reverse])).findings.some(
        (finding) => finding.kind === 'hierarchy-disorder',
      ),
    ).toBe(true)
  })

  it('将两行两列尺寸一致的自由图形网格识别为表格，不报孤立节点', () => {
    const cells = [
      makeShape('cell-1', '阶段', 100, 100),
      makeShape('cell-2', '负责人', 280, 100),
      makeShape('cell-3', '设计', 100, 196),
      makeShape('cell-4', '小王', 280, 196),
    ]
    const extra = makeShape('extra', '未接入流程', 520, 100)
    const mixed = inspectCanvasDocument(makeDoc([...cells, extra]))
    expect(mixed.findings.find((f) => f.kind === 'isolated-node')?.elementIds).toEqual(['extra'])
    const report = inspectCanvasDocument(makeDoc(cells))
    expect(report.findings.some((finding) => finding.kind === 'isolated-node')).toBe(false)
  })

  it('大小文本相互遮挡仍然告警', () => {
    const title = { ...makeText('t1', '阶段标题', 10, 10), size: { width: 660, height: 130 } }
    const caption = makeText('t2', '阶段说明', 30, 20)
    const report = inspectCanvasDocument(makeDoc([title, caption]))
    expect(report.findings.some((f) => f.kind === 'overlapping-elements')).toBe(true)
  })

  it('忽略包含在自由背景容器中的卡片重叠', () => {
    const background = {
      ...makeShape('phase-background', '连接主义阶段', 80, 80),
      size: { width: 560, height: 360 },
    }
    const cards = [
      makeShape('phase-card-1', '深度学习', 100, 120),
      makeShape('phase-card-2', '视觉识别', 300, 120),
      makeShape('phase-card-3', '语音识别', 100, 240),
      makeShape('phase-card-4', '机器翻译', 300, 240),
    ]
    const report = inspectCanvasDocument(makeDoc([background, ...cards]))
    expect(report.findings.some((finding) => finding.kind === 'overlapping-elements')).toBe(false)
  })

  it('同时检出孤立节点、重叠遮挡、层级流向混乱、重复内容与空白图形五类问题', () => {
    const doc = makeDoc([
      makeShape('s1', '网关服务', 100, 160),
      makeShape('s2', '鉴权模块', 360, 160),
      makeShape('s3', '核心数据库', 620, 160),
      makeShape('s4', '网关服务', 635, 170), // 与 s3 重叠且与 s1 重复文本
      makeShape('s5', '', 920, 360), // 孤立且空白
      makeConnector('c1', 's1', 's2'),
      makeConnector('c2', 's2', 's3'),
      makeConnector('c3', 's3', 's2'), // 与 c2 构成双向环路且流向逆序
    ])

    const report = inspectCanvasDocument(doc)
    const kinds = new Set(report.findings.map((item) => item.kind))

    expect(kinds).toEqual(
      new Set([
        'isolated-node',
        'overlapping-elements',
        'hierarchy-disorder',
        'duplicate-content',
        'unnamed-shape',
      ]),
    )
    expect(report.score).toBeLessThan(40)

    const isolated = report.findings.find((item) => item.kind === 'isolated-node')
    expect(isolated?.elementIds).toEqual(expect.arrayContaining(['s4', 's5']))
    expect(isolated?.recommendedTool).toBe('connect_elements')

    const overlapping = report.findings.find((item) => item.kind === 'overlapping-elements')
    expect(overlapping?.elementIds).toEqual(expect.arrayContaining(['s3', 's4']))
    expect(overlapping?.recommendedTool).toBe('arrange_elements')

    const hierarchy = report.findings.find((item) => item.kind === 'hierarchy-disorder')
    expect(hierarchy?.elementIds).toEqual(expect.arrayContaining(['s2', 's3', 'c2', 'c3']))
    expect(hierarchy?.recommendedTool).toBe('arrange_elements')

    const duplicate = report.findings.find((item) => item.kind === 'duplicate-content')
    expect(duplicate?.elementIds).toEqual(expect.arrayContaining(['s1', 's4']))

    const unnamed = report.findings.find((item) => item.kind === 'unnamed-shape')
    expect(unnamed?.elementIds).toEqual(['s5'])
  })

  it('隔离受控 scene 子元素，不把海报全幅叠加与无连线模板卡片误报为异常', () => {
    const posterScene: SceneElement = {
      id: 'scene-poster',
      type: 'scene',
      template: 'editorial-poster',
      title: '决赛战报',
      spec: { template: 'editorial-poster', title: '决赛战报' },
      position: { x: 0, y: 0 },
      size: { width: 1200, height: 800 },
      style: {},
    }
    const bgImage: ImageElement = {
      id: 'poster-bg',
      type: 'image',
      src: 'https://example.com/arena.jpg',
      alt: '赛场主图',
      position: { x: 0, y: 0 },
      size: { width: 1200, height: 800 },
      style: { fit: 'cover' },
      sceneId: 'scene-poster',
    }
    const headline = makeText('poster-title', '突破极限', 80, 520, 'scene-poster')
    const badge = makeShape('poster-badge', '冠军赛', 80, 440, 'scene-poster')
    const cardA = makeShape('card-a', '项目甲', 80, 120, 'scene-poster')
    const cardB = makeShape('card-b', '项目乙', 300, 120, 'scene-poster')

    const doc = makeDoc([posterScene, bgImage, headline, badge, cardA, cardB])
    const report = inspectCanvasDocument(doc)

    expect(report.findings).toEqual([])
    expect(report.score).toBe(100)
  })

  it('隔离 comparison-table 多列重复状态单元格，避免 duplicate-content 与 scene 连线误报', () => {
    const tableScene: SceneElement = {
      id: 'scene-table',
      type: 'scene',
      template: 'comparison-table',
      title: '机型参数对比',
      spec: { template: 'comparison-table', title: '机型参数对比' },
      position: { x: 40, y: 40 },
      size: { width: 960, height: 520 },
      style: {},
    }
    const cellA = makeShape('cell-a', '支持', 120, 200, 'scene-table')
    const cellB = makeShape('cell-b', '支持', 420, 200, 'scene-table')
    const headerA = makeText('header-a', '标准配置', 120, 120, 'scene-table')
    const headerB = makeText('header-b', '标准配置', 420, 120, 'scene-table')
    const sceneLinkA: ConnectorElement = {
      ...makeConnector('sc-link-1', 'cell-a', 'cell-b'),
      sceneId: 'scene-table',
    }
    const sceneLinkB: ConnectorElement = {
      ...makeConnector('sc-link-2', 'cell-b', 'cell-a'),
      sceneId: 'scene-table',
    }

    const doc = makeDoc([tableScene, cellA, cellB, headerA, headerB, sceneLinkA, sceneLinkB])
    const report = inspectCanvasDocument(doc)

    expect(report.findings).toEqual([])
    expect(report.score).toBe(100)
  })
})

describe('inspect_canvas 只读工具接入 ToolRegistry', () => {
  it('经注册表执行返回体检结果且不产生画布事务，dryRun 与分类过滤工作正常', async () => {
    const store = createCanvasStore()
    store.applyTransaction({
      id: 'tx-seed',
      origin: 'user',
      actorId: 'user-1',
      episode: 'ep-seed',
      hlc: { physical: Date.now(), counter: 1 },
      operations: [
        { kind: 'create', element: makeShape('s1', '', 100, 100) },
        { kind: 'create', element: makeShape('s2', '节点二', 110, 105) },
      ],
    })
    const port: ToolStorePort = {
      apply: (tx) => store.applyTransaction(tx),
      getDocument: () => store.getDocument(),
    }
    const ctx: ToolExecutionContext = {
      actorId: 'agent-c',
      episode: 'ep-inspect',
      store: port,
      tempIds: createTempIdScope(() => 'unused'),
    }
    const registry = createBuiltinToolRegistry()
    const txCountBefore = store.getSnapshot().transactions.length

    const dry = await registry.dryRun(
      { callId: 'insp-dry', toolName: 'inspect_canvas', input: {} },
      ctx,
    )
    expect(dry.kind).toBe('plan')
    if (dry.kind === 'plan') {
      expect(dry.plan.creates).toEqual([])
      expect(dry.plan.updates).toEqual([])
      expect(dry.plan.deletes).toEqual([])
    }

    const res = await registry.execute(
      {
        callId: 'insp-1',
        toolName: 'inspect_canvas',
        input: { categories: ['unnamed-shape'] },
      },
      ctx,
    )
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.transaction).toBeUndefined()
    expect(res.affectedIds).toEqual(['s1'])
    expect(res.summary).toContain('空白')
    expect(store.getSnapshot().transactions).toHaveLength(txCountBefore)

    const bad = await registry.execute(
      {
        callId: 'insp-bad',
        toolName: 'inspect_canvas',
        input: { categories: ['unknown-rule'] },
      },
      ctx,
    )
    expect(bad).toMatchObject({ ok: false, code: 'invalid_params' })
  })
})
