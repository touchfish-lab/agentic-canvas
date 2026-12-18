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

  // #362 证据分支 evidence/szzk-regression-20261216 的场景文字重建，坐标用于固定规则边界。
  describe('六个场景逐项核对告警与元素 ID', () => {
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

    it('V2拓展17 会员状态机六状态十条跃迁', () => {
      const nodes = row(['试用中', '已生效', '扣款宽限期', '已冻结', '已取消', '退款吊销'])
      expect(
        inspect([
          ...nodes,
          edge(0, 1, '首次扣款成功'),
          edge(0, 4, '主动取消'),
          edge(1, 2, '扣款失败'),
          edge(2, 1, '补扣成功'),
          edge(2, 3, '宽限到期'),
          edge(3, 1, '续费解冻'),
          edge(1, 4, '取消续费'),
          edge(4, 1, '重新订阅'),
          edge(1, 5, '退款成功'),
          edge(3, 4, '冻结超时'),
        ]),
      ).toEqual([])
    })
    it('V3新增04 验证码校验失败回发送步骤', () => {
      const nodes = row(['输入手机号', '发送验证码', '校验验证码', '设置密码', '注册成功'])
      expect(
        inspect([
          ...nodes,
          { ...nodes[2]!, shapeKind: 'diamond' },
          edge(0, 1),
          edge(1, 2),
          edge(2, 1, '校验失败'),
          edge(2, 3, '校验通过'),
          edge(3, 4),
        ]),
      ).toEqual([])
    })
    it('V3新增12 Mermaid 判断分支与重试回环', () => {
      const nodes = [
        '打开 App',
        '已登录?',
        '输入手机号',
        '输入验证码',
        '校验通过?',
        '进入首页',
      ].map((t, i) => makeShape(String(i), t, 200, 50 + 130 * i))
      for (const text of ['否', '最多重试 5 次']) {
        expect(
          inspect([
            ...nodes,
            { ...nodes[4]!, shapeKind: 'diamond' },
            edge(0, 1),
            edge(1, 5, '是'),
            edge(1, 2, '否'),
            edge(2, 3),
            edge(3, 4),
            edge(4, 5, '是'),
            edge(4, 3, text),
          ]),
        ).toEqual([])
      }
    })
    it('V3新增11 三个阶段包含十二张时间轴卡片', () => {
      const items = ['符号主义', '连接主义复兴', '大模型时代'].flatMap((name, i) => {
        const x = 40 + i * 820
        return [
          { ...makeShape('frame' + i, name, x, 40), size: { width: 800, height: 200 } },
          ...Array.from({ length: 4 }, (_, j) =>
            makeShape(i + '-' + j, '里程碑' + (i * 4 + j), x + 30 + j * 190, 120),
          ),
        ]
      })
      expect(inspect(items)).toEqual([])
    })
    it('V2日常20 砂锅牛腩左侧参考卡与右侧步骤', () => {
      expect(
        inspect([
          makeShape('food', '食材：番茄、牛腩', 20, 50),
          makeShape('spice', '调料：盐、生抽', 20, 180),
          makeShape('0', '牛腩焯水', 260, 50),
          makeShape('1', '砂锅小火慢炖', 260, 180),
          edge(0, 1),
        ]),
      ).toEqual([])
    })
    it('V2日常28 待办表内的阻塞连线不影响表头归属', () => {
      const nodes = ['任务', '负责人', '催法务拿 Logo 授权', '小张', '落地页发布', '小王'].map(
        (label, i) => makeShape(String(i), label, 60 + (i % 2) * 240, 40 + Math.floor(i / 2) * 140),
      )
      expect(inspect([...nodes, edge(2, 4, '阻塞')])).toEqual([])
    })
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
})
