import { describe, expect, it } from 'vitest'
import {
  loginFlow,
  makeConnector,
  makeDoc,
  makeShape,
} from '../../__tests__/fixtures/health-regressions'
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
    expect(check([...flow, link('已冻结', '已取消', '超时不会取消，改为关闭')])).toEqual([])
    for (const label of [
      '提交付款',
      '超时不可取消',
      '超时，取消失败',
      '冻结超过90天不自动取消',
      '禁止超时自动取消',
      '未到期取消',
      '超时取消已失败',
      '超时不会取消',
      '超时取消不可执行',
      '超时取消已停用',
    ]) {
      expect(check([...flow, link('已冻结', '已取消', label)]), label).toContain('已冻结-已取消')
    }
    // 移除向右的退款分支，主轴票数相等时仍然需要核对实际退出动作。
    expect(check([...flow.slice(0, -1), link('已冻结', '已取消', '到期禁止关闭')])).toContain(
      '已冻结-已取消',
    )
    expect(check([...flow.slice(0, -1), link('已冻结', '已取消', '未超时')])).toContain(
      '已冻结-已取消',
    )
    const timeoutTo = (text: string, label = '超时') =>
      check([
        ...flow.slice(0, -1).map((item) => (item.id === '已取消' ? { ...item, text } : item)),
        link('已冻结', '已取消', label),
      ])
    expect(timeoutTo('普通业务')).toContain('已冻结-已取消')
    expect(timeoutTo('取消申请（待审核）')).toContain('已冻结-已取消')
    expect(timeoutTo('已取消（可重新订阅）', '冻结超时')).toEqual([])
    expect(timeoutTo('已终止(到期)')).toEqual([])
  })

  it.each(['重试失败，退回上一步', '重试次数耗尽，重新申请', '重试失败后重新提交'])(
    '耗尽后仍有明确的回退动作（%s）',
    (label) => expect(check(loginFlow(label))).toEqual([]),
  )

  it('重发被禁止或失败时仍检查逆向边，失败后重新发送则构成回路', () => {
    expect(check(loginFlow('失败：重新发送'))).toEqual([])
    expect(check(loginFlow('失败后重发验证码'))).toEqual([])
    for (const label of [
      '禁止重新发送',
      '重新发送失败',
      '重新发送验证码失败',
      'resend disabled',
      '重试均失败',
      '重试已失败',
      '重试未成功',
      '禁止再次重试',
      '重试已被禁用',
      '已明确不许重试',
      '重试后无需再发送',
      '禁止自动重发，转人工',
      'no more retries',
    ]) {
      expect(check(loginFlow(label)), label).toContain('4-3')
    }
  })

  it.each([
    '禁止验证码重发',
    '禁止短信验证码自动重发',
    '重发验证码 3 次均失败',
    '重发 验证码 3 次均失败',
    '重发多次失败',
    '重发短信三次都失败',
    '验证码重发按钮已禁用',
    '重发请求失败',
    '继续付款',
  ])('重发受限或普通逆向操作仍须告警（%s）', (label) => {
    expect(check(loginFlow(label))).toContain('4-3')
  })

  it.each(['验证码重发', '重发验证码 3 次', '重发多次失败，退回上一步'])(
    '正常重发或另有有效回退动作（%s）',
    (label) => expect(check(loginFlow(label))).toEqual([]),
  )

  it.each([
    '重试：失败',
    '重发被拒绝',
    '拒绝自动重发',
    '重试已停用',
    '重试被暂停',
    '暂停重试',
    'retry did not succeed',
    'retry was rejected',
  ])('否定或失败状态不能单独作为回退依据（%s）', (label) => {
    expect(check(loginFlow(label))).toContain('4-3')
  })

  it.each(['重发被拒绝，退回上一步', '重试被暂停后重新申请', 'retry did not succeed, resubmit'])(
    '前一个动作未生效，仍识别后续回退（%s）',
    (label) => expect(check(loginFlow(label))).toEqual([]),
  )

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
      link('校验', '密码', '通过'),
      link('密码', '成功'),
    ]
    for (const forward of ['', '首次发送或重新发送成功']) {
      const flow = [...items, link('发送', '校验', forward)]
      expect(check([...flow, link('校验', '发送', '失败：重新发送')]), forward).toEqual([])
      expect(check([...flow, link('校验', '发送', '失败：继续付款')]), forward).toContain(
        '校验-发送',
      )
    }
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
    for (const label of [
      'do not roll back',
      'rollback disabled',
      'no rollback',
      'rollback is disabled',
      'rollback not allowed',
      'not allowed to roll back',
      "don't roll back",
      'no automatic rollback',
      'shift traffic back failed',
    ]) {
      expect(check([...items, link('rollback', 'canary', label)]), label).toContain(
        'rollback-canary',
      )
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
    const board = [...headings, ...tasks]
    // 标题左右反置，右邻的结论列不能被当作左邻。
    const swapped = headings.map((heading, i) => ({
      ...heading,
      text: headings[1 - i]!.text,
    }))
    expect(check([...swapped, ...tasks], 'isolated-node')).toHaveLength(7)
    const right = board.map((c) => ({
      ...c,
      id: '右' + c.id,
      position: { ...c.position, x: c.position.x + 1600 },
    }))
    expect(check([...board, ...right], 'isolated-node')).toEqual([])
    // 左侧仅余一列，不能借用另一组的待办标题。
    const left = board.filter((c) => c.position.x < 800)
    expect(check([...left, ...right], 'isolated-node')).toEqual(left.map((c) => c.id))
    expect(
      check([...left, ...right.filter((c) => c.position.x > 2400)], 'isolated-node'),
    ).toHaveLength(7)
  })
})
