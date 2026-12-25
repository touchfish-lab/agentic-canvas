import { describe, expect, it } from 'vitest'
import { createCanvasStore } from '../../canvas/store'
import {
  type CanvasElement,
  type ConnectorElement,
  type ImageElement,
  type SceneElement,
  type ShapeElement,
} from '../../shared/element'
import { createBuiltinToolRegistry } from '../builtin'
import { inspectCanvasDocument, withoutBusinessReturns } from '../insights/rule-engine'
import { spatialWarnings } from '../insights/spatialWarnings'
import { isExtremeConnectorDetour, crosses, routeEdge } from '../../canvas/layout/spatial'
import type { ToolExecutionContext, ToolStorePort } from '../registry'
import { createTempIdScope } from '../temp-id'

import {
  makeShape,
  makeConnector,
  makeText,
  makeDoc,
  regressions,
  loginFlow,
} from './fixtures/health-regressions'
import { analyzeCanvasHealth } from '../insights/diagnostics'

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

  it.each(['恢复', '申诉', '退回', '审批成功', '复核成功', '退款成功', '恢复成功', ''])(
    '普通逆向边「%s」与合法回边并行时只报告错连',
    (text) => {
      const nodes = ['申请', '复核', '结案'].map((label, i) =>
        makeShape(String(i), label, 80 + i * 260, 80),
      )
      const edges = [
        makeConnector('a', '0', '1'),
        makeConnector('b', '1', '2'),
        { ...makeConnector('bad', '2', '0'), text },
        { ...makeConnector('retry', '2', '0'), text: '重试' },
      ]
      const report = inspectCanvasDocument(makeDoc([...nodes, ...edges]))
      expect(report.findings.find((f) => f.kind === 'hierarchy-disorder')?.elementIds).toEqual([
        '2',
        '0',
        'bad',
      ])
    },
  )

  it('普通 2×2 业务卡没有表头时，不能视为表格', () => {
    const cards = ['创建订单', '审批', '付款', '发货'].map((text, i) =>
      makeShape(String(i), text, 80 + (i % 2) * 200, 100 + Math.floor(i / 2) * 120),
    )
    expect(
      inspectCanvasDocument(makeDoc(cards)).findings.find((f) => f.kind === 'isolated-node')
        ?.elementIds,
    ).toEqual(['0', '1', '2', '3'])
  })

  it.each(regressions)('$name 按截图布局复核告警和定位清单', ({ elements, expected }) => {
    const findings = inspectCanvasDocument(makeDoc(elements)).findings
    expect(findings.map(({ kind, elementIds }) => [kind, elementIds])).toEqual(expected)
    // 同一组场景加入真正孤立的卡片，避免禁用规则也能通过空告警断言。
    const extra = makeShape('outside', '未分配的任务', 4000, 2400)
    const control = inspectCanvasDocument(makeDoc([...elements, extra])).findings
    expect(control.map(({ kind, elementIds }) => [kind, elementIds])).toEqual([
      ...expected,
      ['isolated-node', [extra.id]],
    ])
  })

  it('判断节点共享终点，第一轮否分支也构成回环', () => {
    expect(inspectCanvasDocument(makeDoc(loginFlow('否'))).findings).toEqual([])
  })

  it('V3新增11 阶段底框内两张年份卡片发生遮挡时仅定位到该对卡片', () => {
    const { elements } = regressions.find(({ name }) => name === 'V3新增11')!
    const previous = elements.find((element) => element.id === 'year-1986')!
    const overlap = elements.map((element) =>
      element.id === 'year-1997' ? { ...element, position: previous.position } : element,
    )
    expect(inspectCanvasDocument(makeDoc(overlap)).findings).toMatchObject([
      { kind: 'overlapping-elements', elementIds: ['year-1986', 'year-1997'] },
    ])
  })

  it('多轴回环不掩盖其他普通逆向边', () => {
    const scene = regressions.find((item) => item.name === 'V2拓展17')!
    const items = [
      ...scene.elements,
      makeShape('p', '新建', 20, 820),
      makeShape('q', '待办', 340, 820),
      makeShape('r', '完成', 660, 820),
      makeConnector('pq', 'p', 'q'),
      makeConnector('qr', 'q', 'r'),
      makeConnector('rp', 'r', 'p'),
      { ...makeConnector('retry', 'r', 'p'), text: '重试' },
    ]
    expect(
      inspectCanvasDocument(makeDoc(items)).findings.find((f) => f.kind === 'hierarchy-disorder')
        ?.elementIds,
    ).toEqual(['r', 'p', 'rp'])
  })
  it('保留并列参考栏和两列待办表', () => {
    const cards = ['甲：说明', '步骤一', '乙：提示', '步骤二'].map((text, i) =>
      makeShape(String(i), text, (i % 2) * 240, Math.floor(i / 2) * 130),
    )
    expect(
      inspectCanvasDocument(makeDoc([...cards, makeConnector('e', '1', '3')])).findings,
    ).toEqual([])
    const cells = ['Task', 'Owner', 'Audit', 'Alex', 'Publish', 'Sam'].map((text, i) =>
      makeShape(String(i), text, (i % 2) * 240, Math.floor(i / 2) * 140),
    )
    expect(
      inspectCanvasDocument(makeDoc([...cells, makeConnector('e', '2', '4')])).findings,
    ).toEqual([])
  })

  it('没有前向路径的重试文案不能删除真实布局边', () => {
    const forward = makeConnector('a', 'start', 'end')
    const retry = { ...makeConnector('b', 'end', 'start'), text: '重试' }
    const unrelated = { ...makeConnector('c', 'end', 'other'), text: '重试' }
    expect(withoutBusinessReturns([forward, retry, unrelated])).toEqual([forward, unrelated])
  })

  it('非中文表格可识别，缺角、远处延长线和单张备注卡仍告警', () => {
    const grid = ['Phase', 'Owner', 'Build', 'Pat'].map((label, i) =>
      makeShape(String(i), label, 60 + (i % 2) * 180, 50 + Math.floor(i / 2) * 96),
    )
    const extra = makeShape('note', '备注：待审批', 60, 590)
    const isolated = (nodes: ShapeElement[]) =>
      inspectCanvasDocument(makeDoc(nodes)).findings.find((f) => f.kind === 'isolated-node')
        ?.elementIds
    expect(isolated([...grid, extra])).toEqual(['note'])
    expect(isolated(grid.slice(0, 3))).toEqual(['0', '1', '2'])
    expect(
      isolated([...grid.slice(0, 2), extra, makeShape('extra', '备注：待确认', 240, 590)]),
    ).toHaveLength(4)
  })

  it('判断回边依据正负出口与前向路径，目标叫验证码也不能替代正向出口', () => {
    const nodes = ['提交', '补充资料', '审核', '完成'].map((label, i) =>
      makeShape(String(i), label, 60 + i * 240, 60),
    )
    const check = (ok: string, label: string) => {
      const items = [
        ...nodes,
        { ...nodes[1]!, text: label },
        { ...nodes[2]!, shapeKind: 'diamond' as const },
        makeConnector('a', '0', '1'),
        makeConnector('b', '1', '2'),
        { ...makeConnector('c', '2', '3'), text: ok },
        { ...makeConnector('d', '2', '1'), text: '否' },
      ]
      return inspectCanvasDocument(makeDoc(items)).findings.find(
        (f) => f.kind === 'hierarchy-disorder',
      )
    }
    expect(check('是', '补充资料')).toBeUndefined()
    expect(check('继续', '验证码')?.elementIds).toContain('d')
  })

  it('保留三条穿卡证据和定位连线，修复集合不含连线', () => {
    const nodes = [
      makeShape('a', '提交', 60, 100),
      makeShape('b', '批准', 310, 100),
      { ...makeText('card', '流程提示', 190, 110), size: { width: 60, height: 60 } },
    ]
    const lines = ['x', 'y', 'z'].map((id) => makeConnector(id, 'a', 'b'))
    const doc = makeDoc([...nodes, ...lines])
    const issue = inspectCanvasDocument(doc).findings.find(
      (f) => f.kind === 'overlapping-elements',
    )!
    expect(issue.crossings).toEqual(
      lines.map((e) => ({ edgeId: e.id, fromId: 'a', toId: 'b', cardId: 'card' })),
    )
    expect(issue.detail.match(/连线穿过/g)).toHaveLength(3)
    expect(issue.elementIds).toEqual(expect.arrayContaining(['x', 'y', 'z', 'card']))
    const health = analyzeCanvasHealth(doc).issues.find((f) => f.kind === 'overlapping-nodes')!
    expect(health.repairElementIds?.slice().sort()).toEqual(['a', 'b', 'card'])
    expect(health.overlapNodeIds).toEqual(['a', 'card'])
  })

  describe('真实穿卡', () => {
    const inspect = (items: CanvasElement[]) =>
      inspectCanvasDocument(makeDoc(items)).findings.map(({ kind, elementIds }) => [
        kind,
        elementIds,
      ])
    const edge = (a: number, b: number, text = '') => ({
      ...makeConnector(a + '-' + b, String(a), String(b)),
      text,
    })
    const row = (labels: string[]) =>
      labels.map((label, i) => makeShape(String(i), label, 60 + i * 250, 100))

    it('V2回归03 申诉线绕过卡片不告警，锚点被卡片遮挡时定位穿卡', () => {
      const items = [...row(['商家申诉', '人工仲裁']), edge(0, 1), edge(1, 0, '补充证据后重新申诉')]
      const hit = makeText('evidence', 'AI 凭证图像初审', 190, 110)
      expect(inspect(items)).toEqual([])
      const findings = inspect([...items, { ...hit, size: { width: 60, height: 60 } }])
      expect(findings).toEqual([['overlapping-elements', ['0', 'evidence', '0-1', '1-0']]])
    })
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

  it('spatialWarnings 与 inspectCanvasDocument 均检出反向显式锚点与极端绕行，且建议不含元素 ID', () => {
    const decision: ShapeElement = {
      ...makeShape('el-dec-001', '满足发布标准吗', 566, 1871),
      shapeKind: 'diamond',
      size: { width: 242, height: 116 },
    }
    const target: ShapeElement = {
      ...makeShape('el-tgt-002', '未达标补齐差距项', 693.5, 2043),
      size: { width: 272, height: 46 },
    }
    const inverted: ConnectorElement = {
      ...makeConnector('el-inv-003', 'el-dec-001', 'el-tgt-002'),
      fromAnchor: 'right',
      toAnchor: 'left',
      text: '未达标',
    }
    const doc = makeDoc([decision, target, inverted])

    const warns = spatialWarnings(doc)
    expect(warns).toContainEqual(
      expect.objectContaining({
        kind: '连线锚点反向',
        elements: expect.arrayContaining([expect.objectContaining({ id: 'el-inv-003' })]),
      }),
    )

    const report = inspectCanvasDocument(doc)
    expect(report.score).toBeLessThan(100)
    const finding = report.findings.find((f) => f.kind === 'overlapping-elements')
    expect(finding).toBeDefined()
    expect(finding?.elementIds).toContain('el-inv-003')
    expect(finding?.repairElementIds).toEqual(expect.arrayContaining(['el-dec-001', 'el-tgt-002']))
    expect(finding?.detail).toContain('锚点方向与节点位置相反')
    expect(finding?.detail).not.toContain('el-')
    expect(finding?.suggestion).not.toContain('el-')

    // 极端绕行工具函数：150px 曼哈顿距离却绕行 4292px 触发告警；宽卡片正常绕过障碍不误报
    expect(
      isExtremeConnectorDetour(
        [
          { x: 380, y: 388 },
          { x: 380, y: 2569 },
          { x: 340, y: 2569 },
          { x: 340, y: 498 },
        ],
        { position: { x: 380, y: 340 }, size: { width: 320, height: 96 } },
        { position: { x: 0, y: 450 }, size: { width: 340, height: 96 } },
      ),
    ).toBe(true)
    expect(
      isExtremeConnectorDetour(
        [
          { x: 370.5, y: 740 },
          { x: 370.5, y: 764 },
          { x: 24, y: 764 },
          { x: 24, y: 930 },
          { x: 370.5, y: 930 },
          { x: 370.5, y: 954 },
        ],
        { position: { x: 48, y: 598 }, size: { width: 645, height: 142 } },
        { position: { x: 48, y: 954 }, size: { width: 645, height: 142 } },
      ),
    ).toBe(false)
  })

  it('连线仅经过菱形与圆形外接盒空白角而不穿入内部时，空间快检与体检引擎均不误报', () => {
    const diamondNode: ShapeElement = {
      ...makeShape('dia', '判断菱形', 200, 100),
      shapeKind: 'diamond',
      size: { width: 200, height: 200 },
    }
    const fromA = { ...makeShape('from-a', '左侧起点', 20, 85), size: { width: 120, height: 60 } }
    const toB = { ...makeShape('to-b', '上方终点', 180, 0), size: { width: 120, height: 60 } }
    const edgeDia: ConnectorElement = {
      ...makeConnector('e-dia', 'from-a', 'to-b'),
      fromAnchor: 'right',
      toAnchor: 'bottom',
    }

    const circleNode: ShapeElement = {
      ...makeShape('cir', '圆形节点', 580, 100),
      shapeKind: 'circle',
      size: { width: 200, height: 200 },
    }
    const fromC = { ...makeShape('from-c', '中间起点', 480, 85), size: { width: 80, height: 60 } }
    const toD = { ...makeShape('to-d', '右侧终点', 560, 0), size: { width: 80, height: 60 } }
    const edgeCir: ConnectorElement = {
      ...makeConnector('e-cir', 'from-c', 'to-d'),
      fromAnchor: 'right',
      toAnchor: 'bottom',
    }

    // 接入连通图，避免触发 isolated-node
    const linkDia: ConnectorElement = {
      ...makeConnector('e-join-dia', 'to-b', 'dia'),
      fromAnchor: 'right',
      toAnchor: 'top',
    }
    const linkCir: ConnectorElement = {
      ...makeConnector('e-join-cir', 'to-d', 'cir'),
      fromAnchor: 'right',
      toAnchor: 'top',
    }
    const doc = makeDoc([
      fromA,
      toB,
      diamondNode,
      fromC,
      toD,
      circleNode,
      edgeDia,
      edgeCir,
      linkDia,
      linkCir,
    ])

    // 确认两条路径确实经过矩形外接盒空白角（外接盒 crosses 为真），但不进入图形内部
    const pathDia = routeEdge(edgeDia, doc.elements)
    const pathCir = routeEdge(edgeCir, doc.elements)
    expect(pathDia.some((p, i) => i > 0 && crosses(pathDia[i - 1]!, p, diamondNode))).toBe(true)
    expect(pathCir.some((p, i) => i > 0 && crosses(pathCir[i - 1]!, p, circleNode))).toBe(true)

    expect(spatialWarnings(doc)).toEqual([])
    const report = inspectCanvasDocument(doc)
    expect(report.findings.filter((f) => f.kind === 'overlapping-elements')).toEqual([])
  })
})
