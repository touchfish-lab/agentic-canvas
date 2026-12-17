import {
  reserveRows,
  layoutCards,
  pushDownstream,
  crosses,
  routeEdge,
} from '../../canvas/layout/spatial'
import { spatialWarnings } from '../insights/spatialWarnings'
/**
 * 体检创作宽限与可定位建议文案（issue #160）：刚手工新建的空白图形不立即扣分，建议中不出现元素 ID。
 */

import { describe, expect, it } from 'vitest'
import {
  createEmptyCanvasDocument,
  type CanvasDocument,
  type CanvasElement,
  type ConnectorElement,
  type ShapeElement,
  type TextElement,
} from '../../shared/element'
import { analyzeCanvasHealth } from '../insights/diagnostics'
import { inspectCanvasDocument } from '../insights/rule-engine'

function makeShape(id: string, text: string, x: number, y: number): ShapeElement {
  return {
    id,
    type: 'shape',
    shapeKind: 'rectangle',
    position: { x, y },
    size: { width: 140, height: 80 },
    text,
    style: {},
  }
}

function makeText(id: string, text: string, x: number, y: number): TextElement {
  return {
    id,
    type: 'text',
    position: { x, y },
    size: { width: 200, height: 60 },
    text,
    style: {},
  }
}

/** 连线的位置与尺寸和真实文档一样由两端节点决定，不用占位几何，以免影响方位计算 */
function link(id: string, from: CanvasElement, to: CanvasElement): ConnectorElement {
  const x = Math.min(from.position.x, to.position.x)
  const y = Math.min(from.position.y, to.position.y)
  return {
    id,
    type: 'connector',
    fromId: from.id,
    toId: to.id,
    position: { x, y },
    size: {
      width: Math.max(from.position.x + from.size.width, to.position.x + to.size.width) - x,
      height: Math.max(from.position.y + from.size.height, to.position.y + to.size.height) - y,
    },
    style: { arrowEnd: true },
  }
}

function makeDoc(elements: readonly CanvasElement[]): CanvasDocument {
  const dict: Record<string, CanvasElement> = {}
  for (const element of elements) dict[element.id] = element
  return { ...createEmptyCanvasDocument(), elements: dict }
}

/** 一张结构连通、满分的示例流程图（与 Mock「生成示例流程图」的版面一致） */
function makeFlowChart(): CanvasElement[] {
  const step1 = makeShape('el-id-step000001', '用户指令', 160, 200)
  const step2 = makeShape('el-id-step000002', 'Agent 推理', 500, 200)
  const step3 = makeShape('el-id-step000003', '画布更新', 840, 200)
  return [
    makeText('el-id-title00001', 'Mock 示例流程', 400, 70),
    step1,
    step2,
    step3,
    link('el-id-link000001', step1, step2),
    link('el-id-link000002', step2, step3),
  ]
}

const FRESH_RECT = 'el-id-06f4abcd12'
const FRESH_TEXT = 'el-id-9be1cdef34'

/** 从工具条新建矩形（落在画布左上角）与文本框之后得到的画布 */
function makeFlowWithFreshElements(extra: readonly CanvasElement[] = []): CanvasDocument {
  return makeDoc([
    ...makeFlowChart(),
    makeShape(FRESH_RECT, '', 80, 80),
    makeText(FRESH_TEXT, '文本', 128, 128),
    ...extra,
  ])
}

function textsOf(report: ReturnType<typeof inspectCanvasDocument>): string[] {
  return report.findings.flatMap((finding) => [finding.title, finding.detail, finding.suggestion])
}

describe('inspectCanvasDocument 尚未定稿元素的创作宽限', () => {
  it('不传 draftElementIds 时按原规则判定：新建的空白图形立即被孤立与空白两条规则检出', () => {
    const report = inspectCanvasDocument(makeFlowWithFreshElements())

    expect(report.findings.map((item) => item.kind).sort()).toEqual([
      'isolated-node',
      'unnamed-shape',
    ])
    expect(report.score).toBe(74)
    expect(report.findings.find((item) => item.kind === 'unnamed-shape')?.elementIds).toEqual([
      FRESH_RECT,
    ])
  })

  it('刚新建的空白图形计入宽限后，不计入「尚未填写标题说明」与孤立图形，也不扣分', () => {
    const report = inspectCanvasDocument(makeFlowWithFreshElements(), {
      draftElementIds: [FRESH_RECT, FRESH_TEXT],
    })

    expect(report.findings).toEqual([])
    expect(report.score).toBe(100)
    // 计数仍如实反映画布上的元素
    expect(report.counts.totalVisibleNodes).toBe(6)
    expect(report.counts.freeVisibleNodes).toBe(6)
    expect(report.counts.connectors).toBe(2)
    expect(report.summary).toContain('画布健康评分 100 分')
  })

  it('只宽限名单内的元素：名单外的空白图形仍按原规则检出', () => {
    const doc = makeFlowWithFreshElements([makeShape('el-id-other00001', '', 900, 560)])

    const report = inspectCanvasDocument(doc, { draftElementIds: [FRESH_RECT, FRESH_TEXT] })

    expect(report.findings.map((item) => item.kind).sort()).toEqual([
      'isolated-node',
      'unnamed-shape',
    ])
    for (const finding of report.findings) {
      expect(finding.elementIds).toEqual(['el-id-other00001'])
    }
    expect(report.score).toBe(74)
  })

  it('空白图形定稿（离开宽限名单）后仍为空，恢复原规则判定', () => {
    const report = inspectCanvasDocument(makeFlowWithFreshElements(), {
      draftElementIds: [FRESH_TEXT],
    })

    expect(report.findings.map((item) => item.kind).sort()).toEqual([
      'isolated-node',
      'unnamed-shape',
    ])
    expect(report.score).toBe(74)
  })

  it('给图形填入文字后按原规则判定：不再算空白，但未连线时仍会被孤立规则检出', () => {
    const base = makeFlowWithFreshElements()
    const doc = {
      ...base,
      elements: { ...base.elements, [FRESH_RECT]: makeShape(FRESH_RECT, '人工补充', 80, 80) },
    }

    const report = inspectCanvasDocument(doc, { draftElementIds: [FRESH_TEXT] })

    expect(report.findings).toHaveLength(1)
    expect(report.findings[0]?.kind).toBe('isolated-node')
    expect(report.findings[0]?.elementIds).toEqual([FRESH_RECT])
    expect(report.score).toBe(82)
  })

  it('宽限对全部规则生效：刚新建的元素不会立刻触发重叠遮挡、重复文案与孤立判定', () => {
    // 两个刚新建的占位文本框文字相同，新矩形与已有节点重名、重叠且尚未连线
    const start = makeShape('el-id-node000001', '开始', 160, 200)
    const end = makeShape('el-id-node000002', '结束', 500, 200)
    const doc = makeDoc([
      start,
      end,
      link('el-id-link000001', start, end),
      makeText('el-id-text000001', '文本', 80, 420),
      makeText('el-id-text000002', '文本', 320, 420),
      makeShape('el-id-overlap001', '开始', 170, 210),
    ])

    const original = inspectCanvasDocument(doc)
    expect(original.findings.map((item) => item.kind).sort()).toEqual([
      'duplicate-content',
      'isolated-node',
      'overlapping-elements',
    ])

    const withGrace = inspectCanvasDocument(doc, {
      draftElementIds: ['el-id-text000001', 'el-id-text000002', 'el-id-overlap001'],
    })
    expect(withGrace.findings).toEqual([])
    expect(withGrace.score).toBe(100)
  })

  it('宽限元素不会改变其它节点原有的判定结果', () => {
    // 两个已连线的节点本身没有问题；新建的空白矩形不应让它们被连带判定
    const start = makeShape('el-id-node000001', '开始', 160, 200)
    const end = makeShape('el-id-node000002', '结束', 500, 200)
    const doc = makeDoc([
      start,
      end,
      link('el-id-link000001', start, end),
      makeShape(FRESH_RECT, '', 80, 80),
    ])

    const report = inspectCanvasDocument(doc, { draftElementIds: [FRESH_RECT] })

    expect(report.findings).toEqual([])
    expect(report.score).toBe(100)
  })
})

describe('体检建议使用可定位的元素名称', () => {
  it('空白图形用「方位 + 类型」指代，建议全文不出现元素 ID', () => {
    const doc = makeDoc([
      ...makeFlowChart(),
      makeShape('el-id-06f4abcd12', '', 80, 80),
      makeShape('el-id-8ec1abcd34', '', 900, 560),
    ])

    const report = inspectCanvasDocument(doc)

    expect(report.findings).toHaveLength(2)
    const isolated = report.findings.find((item) => item.kind === 'isolated-node')
    const unnamed = report.findings.find((item) => item.kind === 'unnamed-shape')
    expect(isolated?.title).toBe('发现 2 个孤立图形节点')
    expect(isolated?.detail).toBe(
      '左上角的矩形、右下角的矩形 尚未与其余节点建立连线，流程结构可能存在断点。',
    )
    expect(unnamed?.title).toBe('2 个图形尚未填写标题说明')
    expect(unnamed?.detail).toBe(
      '左上角的矩形、右下角的矩形 为空白图形，尚未填写文字，对话上下文与语义检索均无法识别其含义。',
    )

    for (const text of textsOf(report)) {
      expect(text).not.toContain('el-id-')
    }
    // 修复提示词保留工具引导语，仍能被 Mock 规划器的体检分支识别
    expect(isolated?.suggestion).toBe(
      '请结合业务前后关系调用 connect_elements 为 左上角的矩形、右下角的矩形 补充连线，保留表头、注释和背景，不要仅为消除告警删除元素。',
    )
    expect(unnamed?.suggestion).toBe(
      '建议调用 update_elements 为 左上角的矩形、右下角的矩形 补充明确的业务说明文本。',
    )
  })

  it('有名称的元素用「类型「名称」」指代', () => {
    const doc = makeDoc([
      ...makeFlowChart(),
      makeShape('el-id-06f4abcd12', '人工补充', 80, 80),
      makeText('el-id-9be1cdef34', '说明', 128, 128),
    ])

    const report = inspectCanvasDocument(doc)

    expect(report.findings).toHaveLength(1)
    expect(report.findings[0]?.detail).toBe(
      '矩形「人工补充」 尚未与其余节点建立连线，流程结构可能存在断点。',
    )
    for (const text of textsOf(report)) {
      expect(text).not.toContain('el-id-')
    }
  })

  it('重叠、重复文案与流向混乱的建议同样不含元素 ID', () => {
    const dup1 = makeShape('el-id-dup0000001', '网关服务', 100, 160)
    const dup2 = makeShape('el-id-dup0000002', '网关服务', 120, 170) // 与 dup1 重叠且重名
    const dup3 = makeShape('el-id-dup0000003', '核心数据库', 620, 160)
    const dup4 = makeShape('el-id-dup0000004', '网关服务', 635, 170) // 与 dup3 重叠且与 dup1 重名
    const doc = makeDoc([
      dup1,
      dup2,
      dup3,
      dup4,
      link('el-id-lnk0000001', dup1, dup2),
      link('el-id-lnk0000002', dup2, dup3),
      link('el-id-lnk0000003', dup3, dup2), // 与上一条构成双向环路且流向逆序
    ])

    const report = inspectCanvasDocument(doc)

    expect(report.findings.map((item) => item.kind)).toEqual(
      expect.arrayContaining(['overlapping-elements', 'duplicate-content', 'hierarchy-disorder']),
    )
    expect(report.findings.find((item) => item.kind === 'overlapping-elements')?.detail).toContain(
      '交集面积占比超过 4%',
    )
    expect(report.findings.find((item) => item.kind === 'duplicate-content')?.detail).toContain(
      '重复文本 矩形「网关服务」',
    )
    expect(report.findings.find((item) => item.kind === 'hierarchy-disorder')?.detail).toBe(
      '矩形「核心数据库」 与 矩形「网关服务」 存在双向互连环路',
    )
    for (const text of textsOf(report)) {
      expect(text).not.toContain('el-id-')
    }
  })

  it('同一方位的两个无名元素用序号区分，避免「某图形 与 某图形」的歧义', () => {
    // 画布上只有这两个图形时，它们的中心都落在整体范围的中间一格
    const doc = makeDoc([
      makeShape('el-id-aaaaaaaaaa', '', 100, 100),
      makeShape('el-id-bbbbbbbbbb', '', 110, 105),
    ])

    const report = inspectCanvasDocument(doc)

    expect(report.findings.find((item) => item.kind === 'overlapping-elements')?.detail).toContain(
      '中间的矩形（第 1 个） 与 中间的矩形（第 2 个）',
    )
  })

  it('涉及的元素较多时点名前三个并折叠为「等 N 个元素」', () => {
    // 没有任何连线的画布上，至少 3 个自由图形才会提示缺少关联
    const blanks = Array.from({ length: 5 }, (_, index) =>
      makeShape(`el-id-blank0000${index}`, '', 80 + index * 40, 600),
    )

    const report = inspectCanvasDocument(makeDoc(blanks))

    const unnamed = report.findings.find((item) => item.kind === 'unnamed-shape')
    expect(unnamed?.elementIds).toHaveLength(5)
    expect(unnamed?.detail).toContain(' 等 5 个元素')
    const isolated = report.findings.find((item) => item.kind === 'isolated-node')
    expect(isolated?.title).toBe('发现 5 个孤立图形节点')
    expect(isolated?.detail).toContain(' 等 5 个元素')
    expect(isolated?.suggestion).toContain(' 等 5 个元素')
  })
})

describe('analyzeCanvasHealth 工作台体检入口', () => {
  it('0 个有效问题时分数为 100 且问题列表为空', () => {
    expect(
      analyzeCanvasHealth(makeFlowWithFreshElements(), {
        draftElementIds: [FRESH_RECT, FRESH_TEXT],
      }),
    ).toEqual({ issues: [], score: 100 })
    expect(analyzeCanvasHealth(makeDoc(makeFlowChart()))).toEqual({ issues: [], score: 100 })
  })

  it('宽限名单原样透传给规则引擎：定稿后同一张画布恢复扣分', () => {
    const settled = analyzeCanvasHealth(makeFlowWithFreshElements(), {
      draftElementIds: [FRESH_TEXT],
    })

    expect(settled.issues.map((issue) => issue.kind).sort()).toEqual([
      'empty-shape',
      'isolated-node',
    ])
    expect(settled.score).toBe(74)
    // 面板展示的描述与交给 AI 的修复提示词都不再出现元素 ID
    for (const issue of settled.issues) {
      expect(issue.description).not.toContain('el-id-')
      expect(issue.suggestedPrompt).not.toContain('el-id-')
    }
    expect(settled.issues.find((issue) => issue.kind === 'empty-shape')?.description).toContain(
      '左上角的矩形',
    )
  })
})

describe('空间快检的文字边界和重复卡片', () => {
  it('轴标签接触或跨过底框时定位双方，保留框内文字、正常留白及模板图元', () => {
    const frame = {
      ...makeShape('frame', '左上象限底框', 180, 250),
      size: { width: 516, height: 620 },
    }
    const card = makeShape('card', '正文', 220, 350)
    const title = makeText('title', '左上象限', 220, 270)
    const label = { ...makeText('axis', '↑ 极致性能', 160, 220), size: { width: 500, height: 30 } }
    const expected = [
      {
        kind: '文字压框',
        elements: [
          { id: 'axis', name: '↑ 极致性能' },
          { id: 'frame', name: '左上象限底框' },
        ],
      },
    ]
    const doc = makeDoc([frame, card, title, label])
    expect(spatialWarnings(doc, ['frame'])).toEqual(expected)
    expect(spatialWarnings(doc, ['card'])).toEqual([])
    const crossing = { ...label, position: { x: 160, y: 230 } }
    expect(spatialWarnings(makeDoc([frame, card, title, crossing]), ['axis'])).toEqual(expected)
    expect(
      spatialWarnings(makeDoc([frame, card, title, { ...crossing, sceneId: 'template' }])),
    ).toEqual([])
    expect(
      spatialWarnings(makeDoc([frame, card, title, { ...label, position: { x: 160, y: 214 } }])),
    ).toEqual([])
  })

  it('重复孤立副本通过整段文案匹配，忽略换行与逗号，保留同名已连线或已分组的节点', () => {
    const source = makeShape('start', '选型', 0, 0)
    const connected = makeShape('connected', 'vLLM\nPagedAttention\nTP/PP/DP 跨节点', 240, 0)
    const edge = link('edge', source, connected)
    const copy = makeShape('copy', 'vLLM\nPagedAttention，TP/PP/DP 跨节点', 480, 0)
    const group = { ...makeShape('group', '分区', 0, 150), size: { width: 300, height: 300 } }
    const grouped = makeShape('grouped', connected.text, 20, 190)
    const different = makeShape('other', 'vLLM\n本地部署', 720, 0)
    const all = [copy, source, connected, edge, group, grouped, different]
    const doc = makeDoc(all)
    const expected = [
      {
        kind: '疑似重复孤立节点',
        elements: [
          { id: copy.id, name: copy.text },
          { id: connected.id, name: connected.text },
        ],
      },
    ]
    expect(spatialWarnings(doc)).toEqual(expected)
    expect(spatialWarnings(doc, ['copy'])).toEqual(expected)
    expect(spatialWarnings(doc, ['edge'])).toEqual(expected)
    expect(spatialWarnings(doc, ['grouped'])[0]?.elements.map((n) => n.id)).toEqual([
      'copy',
      'grouped',
    ])
    expect(spatialWarnings(doc, ['other'])).toEqual([])
    expect(spatialWarnings(makeDoc([...all, link('next', connected, copy)]))).toEqual([])
    const statuses = [0, 1, 2].map((i) => makeShape('status-' + i, '未开始', 200 * i, 0))
    expect(spatialWarnings(makeDoc(statuses))).toEqual([])
  })
})

describe('增量建图的几何约束', () => {
  it('空白图形与重叠分别检出，矩形包含至少两个子元素时才豁免空白提示', () => {
    const a = makeShape('a', '', 0, 0)
    const b = makeShape('b', '  ', 10, 10)
    const frame = { ...makeShape('frame', '', -20, -20), size: { width: 360, height: 220 } }
    const issues = analyzeCanvasHealth(makeDoc([a, b, frame])).issues
    expect(issues.find((i) => i.kind === 'empty-shape')?.elementIds).toEqual(['a', 'b'])
    expect(issues.find((i) => i.kind === 'overlapping-nodes')?.elementIds).toEqual(['a', 'b'])
    const single = analyzeCanvasHealth(makeDoc([a, frame])).issues
    expect(single.find((i) => i.kind === 'empty-shape')?.elementIds).toEqual(['a', 'frame'])
  })

  it('忽略容器与长标题，保留内部卡片，真实冲突能定位双方', () => {
    const cards = Array.from({ length: 15 }, (_, i) =>
      makeShape('n' + i, '便签' + i, 24 + (i % 5) * 180, 140 + Math.floor(i / 5) * 120),
    )
    const header = { ...makeText('t', '主标题', 0, 0), size: { width: 900, height: 60 } }
    const frame = { ...makeShape('frame', '分区', 0, 90), size: { width: 980, height: 500 } }
    const all = [header, ...cards, frame]
    expect(layoutCards(all)).toEqual(cards)
    const findings = inspectCanvasDocument(makeDoc(all)).findings.map((f) => f.kind)
    expect(findings).not.toContain('isolated-node')
    expect(findings).not.toContain('overlapping-elements')
    expect(findings).not.toContain('hierarchy-disorder')
    const moved = reserveRows(all, [makeShape('detail', '详情', 24, 240)])
    expect(moved).toHaveLength(10)
    expect(moved[0]!.data.position.y).toBe(344)
    expect(spatialWarnings(makeDoc(all))).toEqual([])
    expect(spatialWarnings(makeDoc([...all, makeShape('x', '插入', 50, 140)]))).toEqual([
      {
        kind: '重叠',
        elements: [
          { id: 'x', name: '插入' },
          { id: 'n0', name: '便签0' },
        ],
      },
    ])
  })
  it('扩宽第 4 列时同步平移三行末列', () => {
    const cards = Array.from({ length: 15 }, (_, i) =>
      makeShape(String(i), '步骤', (i % 5) * 180, Math.floor(i / 5) * 120),
    )
    const changes = new Map<string, CanvasElement>([
      ['3', { ...cards[3]!, size: { width: 400, height: 80 } }],
    ])
    pushDownstream(cards, changes)
    for (const id of ['4', '9', '14'])
      expect(changes.get(id)?.position.x).toBeGreaterThanOrEqual(956)
  })
  it('绕开中间障碍，双向线分道', () => {
    const a = makeShape('a', 'A', 0, 0),
      b = makeShape('b', 'B', 200, 0),
      c = makeShape('c', 'C', 400, 0)
    const ac = link('ac', a, c),
      ca = link('ca', c, a)
    const path = routeEdge(ac, { a, b, c, ac })
    expect(path.slice(1).some((p, i) => crosses(path[i]!, p, b))).toBe(false)
    expect(spatialWarnings(makeDoc([a, b, c, ac]))).toEqual([])
    const withOldConflict = makeDoc([
      a,
      b,
      c,
      ac,
      makeShape('x', '旧', 800, 0),
      makeShape('y', '旧', 820, 0),
    ])
    expect(spatialWarnings(withOldConflict, ['ac'])).toEqual([])
    expect(spatialWarnings(withOldConflict)).toHaveLength(1)
    const map = { a, c, ac, ca }
    expect(Math.abs(routeEdge(ac, map)[1]!.y - routeEdge(ca, map)[1]!.y)).toBeGreaterThanOrEqual(16)
  })
})

it('12 像素同层重叠和空白矩形同时检出', () => {
  const report = inspectCanvasDocument(
    makeDoc([
      makeShape('a', '步骤', 0, 0),
      makeShape('b', '付款', 128, 0),
      makeShape('c', '', 320, 0),
    ]),
  )
  expect(report.findings.map((f) => f.kind)).toEqual(
    expect.arrayContaining(['overlapping-elements', 'unnamed-shape']),
  )
})

it('扩宽覆盖两列时保持原顺序和净空，与文档顺序无关', () => {
  const a = makeShape('a', 'A', 0, 84),
    b = makeShape('b', 'B', 164, 84),
    c = makeShape('c', 'C', 328, 84)
  for (const nodes of [
    [a, b, c],
    [c, b, a],
  ]) {
    const changes = new Map<string, CanvasElement>([
      ['a', { ...a, size: { width: 400, height: 80 } }],
    ])
    pushDownstream(nodes, changes)
    expect(changes.get('b')?.position.x).toBe(424)
    expect(changes.get('c')!.position.x).toBeGreaterThanOrEqual(424 + 140 + 16)
  }
})

it('一次扩宽跨过三列，按原列序逐列推开', () => {
  const cards = [0, 1, 2, 3].map((i) => makeShape(String(i), String(i), i * 164, 84))
  const changes = new Map<string, CanvasElement>([
    ['0', { ...cards[0]!, size: { width: 600, height: 80 } }],
  ])
  pushDownstream(cards.reverse(), changes)
  expect(['1', '2', '3'].map((id) => changes.get(id)?.position.x)).toEqual([624, 788, 952])
})

it('直线与起点两侧受阻时沿空隙转弯；端点被覆盖则保留告警', () => {
  const a = makeShape('a', '起点', 0, 160),
    c = makeShape('c', '终点', 600, 160)
  const ac = link('ac', a, c)
  const obstacles = [
    makeShape('middle', '中间', 300, 160),
    makeShape('up', '上', 40, 72),
    makeShape('down', '下', 40, 248),
  ]
  const elements = [a, c, ac, ...obstacles]
  const doc = makeDoc(elements)
  const path = routeEdge(ac, doc.elements)
  expect(path.length).toBeGreaterThan(4)
  for (const [i, p] of path.entries()) {
    if (!i) continue
    const before = path[i - 1]!
    expect(before.x === p.x || before.y === p.y).toBe(true)
    expect(obstacles.some((n) => crosses(before, p, n))).toBe(false)
  }
  expect(spatialWarnings(doc, ['ac'])).toEqual([])
  const stuck = makeDoc([...elements, makeShape('trap', '封口', 110, 170)])
  expect(spatialWarnings(stuck, ['ac'])).toContainEqual(
    expect.objectContaining({ kind: '连线需绕行' }),
  )
})

it.each(['x', 'y'] as const)(
  '不等距的多处扩容按原顺序传播，逆序输入仍保持净空和对齐 %s',
  (axis) => {
    const origins = [0, 287, 466, 634, 915]
    const widths = [874, 140, 300, 140, 140]
    const nodes = Array.from({ length: 15 }, (_, i) => {
      const x = origins[i % 5]!
      const y = 112 * Math.floor(i / 5)
      const node = makeShape(String(i), '内容', x, y)
      return axis === 'x'
        ? node
        : { ...node, position: { x: y, y: x }, size: { width: 80, height: 140 } }
    })
    for (const input of [nodes, [...nodes].reverse()]) {
      for (const seeds of [
        [0, 7],
        [7, 0],
      ]) {
        const changes = new Map<string, CanvasElement>(
          seeds.map((i) => {
            const n = nodes[i]!
            return [
              n.id,
              { ...n, size: { ...n.size, [axis === 'x' ? 'width' : 'height']: widths[i % 5] } },
            ]
          }),
        )
        pushDownstream(input, changes)
        const final = nodes.map((n) => changes.get(n.id) ?? n)
        for (let row = 0; row < 3; row++) {
          const line = final.slice(5 * row, 5 * (row + 1))
          expect(line.map((n) => n.position[axis])).toEqual([0, 898, 1062, 1386, 1550])
        }
      }
    }
  },
)

it('同排的宽卡片仍随列移动，主动跨到空白区时不牵动沿途节点', () => {
  const nodes = [0, 231, 459, 586].map((x, i) => ({
    ...makeShape(String(i), '内容', x, 80),
    size: { width: [103, 89, 93, 194][i]!, height: 80 },
  }))
  expect(layoutCards(nodes)).toEqual(nodes)
  const changes = new Map<string, CanvasElement>([
    ['0', { ...nodes[0]!, size: { width: 564, height: 80 } }],
    ['1', { ...nodes[1]!, size: { width: 526, height: 80 } }],
  ])
  pushDownstream(nodes, changes)
  expect(changes.get('3')?.position.x).toBe(1255)
  const move = new Map<string, CanvasElement>([
    ['0', { ...nodes[0]!, position: { x: 2000, y: 80 } }],
  ])
  pushDownstream(nodes, move)
  expect([...move.keys()]).toEqual(['0'])
})
