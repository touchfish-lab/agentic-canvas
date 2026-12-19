import { describe, expect, it } from 'vitest'
import { makeConnector, makeDoc, makeShape } from '../../__tests__/fixtures/health-regressions'
import { inspectCanvasDocument } from '../rule-engine'

describe('画布体检与实际布局一致', () => {
  const chain = [
    ...['创建订单', '审批', '付款', '发货'].map((label, i) =>
      makeShape(String(i), label, 100 + i * 230, 100),
    ),
    makeConnector('a', '0', '1'),
    makeConnector('b', '1', '2'),
  ]

  it.each([
    [true, false],
    [true, true],
    [false, false],
  ])('单向正序、双向或无向关系不误报逆序（起点 %s，终点 %s）', (arrowStart, arrowEnd) => {
    const link = { ...makeConnector('c', '3', '2'), style: { arrowStart, arrowEnd } }
    expect(inspectCanvasDocument(makeDoc([...chain, link])).findings).toEqual([])
  })

  it('起点箭头按可见方向定位逆序节点和连线', () => {
    const link = { ...makeConnector('c', '2', '3'), style: { arrowStart: true, arrowEnd: false } }
    const report = inspectCanvasDocument(makeDoc([...chain, link]))
    expect(report.findings).toMatchObject([
      { kind: 'hierarchy-disorder', elementIds: ['3', '2', 'c'], repairElementIds: ['3', '2'] },
    ])
  })

  it('紧凑的四张普通业务卡仍告警，同一几何布局有表头时免检', () => {
    const check = (labels: string[]) => {
      const cards = labels.map((text, i) =>
        makeShape(String(i), text, 100 + (i % 2) * 170, 100 + Math.floor(i / 2) * 90),
      )
      return inspectCanvasDocument(makeDoc(cards)).findings
    }
    expect(check(['创建订单', '审批', '付款', '发货'])).toMatchObject([
      { kind: 'isolated-node', elementIds: ['0', '1', '2', '3'] },
    ])
    expect(check(['阶段', '负责人', '付款', '小王'])).toEqual([])
    expect(check(['Phase', 'Owner', 'Pay', 'Pat'])).toEqual([])
    expect(check(['甲', '乙', '丙', '丁', '戊', '己'])).toEqual([])
  })

  it('自定义列名以统一表头样式识别，不吸收网格外的卡片', () => {
    const grid = ['星系', '直径', '银河系', '十万光年'].map((text, i) => ({
      ...makeShape(String(i), text, 100 + (i % 2) * 170, 100 + Math.floor(i / 2) * 90),
      style: i < 2 ? { fill: '#e2f3ef' } : {},
    }))
    const report = inspectCanvasDocument(makeDoc([...grid, makeShape('extra', '待办', 100, 400)]))
    expect(report.findings).toMatchObject([{ kind: 'isolated-node', elementIds: ['extra'] }])
  })
})

// #362 在线样本保留节点的实际尺寸、相对位置和边标签，排除无关装饰。
describe('在线画布的业务回路与分栏待办', () => {
  const card = (id: string, x: number, y: number, width: number, height: number, text = id) => ({
    ...makeShape(id, text, x, y),
    size: { width, height },
  })
  const link = (from: string, to: string, text = '') => ({
    ...makeConnector(from + '-' + to, from, to),
    text,
  })
  const check = (items: Parameters<typeof makeDoc>[0], kind = 'hierarchy-disorder') =>
    inspectCanvasDocument(makeDoc(items)).findings.find((f) => f.kind === kind)?.elementIds ?? []

  it('V2拓展17 重试耗尽后冻结，解冻与超时取消均为合法状态转换', () => {
    const nodes = [
      card('试用中', 24, 208, 190, 190),
      card('已生效', 384, 208, 200, 200),
      card('宽限期', 764, 115, 190, 190),
      card('已冻结', 764, 388, 227, 190),
      card('已取消', 364, 588, 200, 200),
      card('退款吊销', 1124, 208, 220, 150),
    ].map((n, i) => ({ ...n, shapeKind: i === 5 ? ('hexagon' as const) : ('circle' as const) }))
    const flow = [
      ...nodes,
      link('试用中', '已生效'),
      link('试用中', '已取消'),
      link('已生效', '宽限期', '扣款失败'),
      link('宽限期', '已生效', '宽限期内补扣成功'),
      link('宽限期', '已冻结', '到期 7 次重试均失败'),
      link('已冻结', '已生效', '冻结期内续费解冻'),
      link('已生效', '已取消', '取消自动续费'),
      link('已取消', '已生效', '重新订阅成功'),
      link('已生效', '退款吊销'),
    ]
    expect(check([...flow, link('已冻结', '已取消', '冻结超 90 天自动取消')])).toEqual([])
    expect(check([...flow, link('已冻结', '已取消', '提交付款')])).toContain('已冻结-已取消')
  })

  it('V3新增04 重发分支与正向校验同时保留，未知反向关系仍告警', () => {
    const items = [
      card('开始', 40, 377, 124, 46),
      card('手机', 256, 377, 124, 46),
      card('发送', 472, 377, 124, 46),
      { ...card('校验', 688, 355, 189, 90), shapeKind: 'diamond' as const },
      card('密码', 969, 377, 124, 46),
      card('成功', 1185, 377, 124, 46),
      link('开始', '手机'),
      link('手机', '发送'),
      link('发送', '校验'),
      link('校验', '密码', '通过'),
      link('密码', '成功'),
    ]
    expect(check([...items, link('校验', '发送', '失败：重新发送')])).toEqual([])
    expect(check([...items, link('校验', '发送', '失败：继续付款')])).toContain('校验-发送')
  })

  it('V3新增05 英文回滚须存在正向路径，不能屏蔽无关逆序', () => {
    const items = [
      card('canary', 1543, 377, 124, 46),
      { ...card('metrics', 1759, 333, 280, 134), shapeKind: 'diamond' as const },
      card('full', 2136, 341, 184, 46),
      card('rollback', 2131, 413, 193, 46),
      link('canary', 'metrics'),
      link('metrics', 'full', 'healthy'),
      link('metrics', 'rollback', 'degraded'),
    ]
    expect(check([...items, link('rollback', 'canary', 'shift traffic back')])).toEqual([])
    for (const label of ['do not roll back', 'rollback disabled', 'no rollback']) {
      expect(check([...items, link('rollback', 'canary', label)])).toContain('rollback-canary')
    }
    expect(
      check([...items.slice(0, -1), link('rollback', 'canary', 'shift traffic back')]),
    ).toContain('rollback-canary')
  })

  it('V2日常28 成组的责任人和截止日期卡片可独立展示，保留外部业务告警', () => {
    const headings = [
      card('会议结论', 112, 277, 520, 132),
      card('责任人待办（按截止先后）', 878, 320, 380, 46),
    ]
    const tasks = [
      card('a', 212, 461, 320, 84, '甲｜今天下班前\n确认授权'),
      card('b', 908, 461, 320, 84, '乙｜周五前\n视觉稿'),
      card('c', 212, 621, 320, 84, '丙｜周末前\n报名接口'),
      card('d', 908, 621, 320, 84, '测试｜下周一\n联调'),
      card('e', 40, 781, 664, 84, '团队｜下周三\n正式发布'),
    ]
    const external = card('独立业务', 1700, 621, 320, 84)
    for (const edges of [[], [link('a', 'e', '阻塞发布')]]) {
      expect(check([...headings, ...tasks, ...edges, external], 'isolated-node')).toEqual([
        '独立业务',
      ])
    }
    expect(
      check([...headings, ...tasks.map((n) => ({ ...n, text: n.id }))], 'isolated-node'),
    ).toHaveLength(7)
  })
})
