/**
 * 离线演示首次体验的诚实性（issue #149）：
 * 1) 未命中任何规则的指令如实说明离线演示支持的范围与切换入口，不写入与输入无关的元素；
 * 2) 流程类请求保留，标题取自输入主题，并说明三个步骤只是占位；
 * 3) 全部回复分支只用元素名称指代元素，不含元素 ID 与内部说法；
 * 4) 就地微调三个快捷项在离线演示下各有确定的效果，做不到的如实说明。
 */

import { describe, expect, it } from 'vitest'
import { createAppAssembly } from '../../../app/assembly'
import { describeElements } from '../../../canvas/elementDisplayName'
import { createCanvasStore } from '../../../canvas/store'
import { AgentHarness } from '../../harness'
import { AgentSession, SessionRecorder } from '../../session'
import { buildSessionHistory } from '../../session/history'
import { composePromptWithContext, findCanvasSkill } from '../../skills/catalog'
import {
  INLINE_QUICK_ACTIONS,
  matchInlineQuickAction,
  type InlineQuickAction,
} from '../../skills/inlineQuickActions'
import {
  createEmptyCanvasDocument,
  type CanvasDocument,
  type CanvasElement,
  type ShapeElement,
  type TextElement,
} from '../../../shared/element'
import { MOCK_DEMO_SCOPE, MOCK_SWITCH_HINT } from '../mock-planner'

class MemoryStorage implements Storage {
  private readonly map = new Map<string, string>()
  get length(): number {
    return this.map.size
  }
  clear(): void {
    this.map.clear()
  }
  getItem(key: string): string | null {
    return this.map.get(key) ?? null
  }
  key(index: number): string | null {
    return [...this.map.keys()][index] ?? null
  }
  removeItem(key: string): void {
    this.map.delete(key)
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value)
  }
}

/** 离线演示支持范围内的每一项，回复里都要点到 */
const SCOPE_KEYWORDS = [
  '示例流程',
  '时间线',
  '对比表',
  '思维导图',
  '海报',
  '整理',
  '体检',
  '解释',
] as const

/** 用户可见文案里不应出现的内部说法 */
const INTERNAL_TERMS_RE = /registry|chip|工具执行|C 的/i

function rectangle(id: string, text: string, x: number, y: number): ShapeElement {
  return {
    id,
    type: 'shape',
    shapeKind: 'rectangle',
    position: { x, y },
    size: { width: 160, height: 80 },
    text,
    style: { fill: '#fef3c7', stroke: '#d97706', color: '#78350f' },
  }
}

function note(id: string, text: string, x: number, y: number, fontSize = 24): TextElement {
  return {
    id,
    type: 'text',
    position: { x, y },
    size: { width: 240, height: 48 },
    text,
    style: { fontSize },
  }
}

function seed(elements: readonly CanvasElement[]): CanvasDocument {
  return {
    ...createEmptyCanvasDocument({ id: 'canvas-mock-honesty', title: '离线演示诚实性' }),
    elements: Object.fromEntries(elements.map((element) => [element.id, element])),
  }
}

interface SetupOptions {
  readonly document?: CanvasDocument
  readonly mentionedIds?: readonly string[]
}

function makeSetup(options: SetupOptions = {}) {
  const store = createCanvasStore(options.document ?? createEmptyCanvasDocument())
  const session = new AgentSession('canvas-mock-honesty', new MemoryStorage())
  const { panelDeps } = createAppAssembly(store, {
    getLocalActorIds: () => 'local-user-1',
    getPeerNames: () => ({}),
    getMentionedIds: () => options.mentionedIds ?? [],
  })
  const harness = new AgentHarness({
    runtime: panelDeps.runtime,
    executeTool: panelDeps.executeTool,
    guardToolCall: panelDeps.guardToolCall,
    context: panelDeps.context,
    history: () => buildSessionHistory(session.surfaceEvents()),
    plugins: [new SessionRecorder(session)],
  })
  return { store, harness }
}

async function runTurn(
  harness: AgentHarness,
  message: string,
): Promise<{ readonly text: string; readonly tools: readonly string[] }> {
  const chunks: string[] = []
  const tools: string[] = []
  for await (const event of harness.send(message)) {
    if (event.kind === 'text-delta') chunks.push(event.text)
    if (event.kind === 'tool-started') tools.push(event.call.toolName)
  }
  return { text: chunks.join(''), tools }
}

function elementsOf(store: ReturnType<typeof createCanvasStore>): readonly CanvasElement[] {
  return Object.values(store.getDocument().elements)
}

function titleOf(store: ReturnType<typeof createCanvasStore>): string | undefined {
  return elementsOf(store)
    .filter((element): element is TextElement => element.type === 'text')
    .map((element) => element.text)
    .join('|')
}

function quickAction(id: InlineQuickAction['id']): InlineQuickAction {
  const action = INLINE_QUICK_ACTIONS.find((item) => item.id === id)
  if (action === undefined) throw new Error(`缺少快捷项 ${id}`)
  return action
}

/** 与 App 的 handleInlineAskAi 一致：快捷项提交时带上「针对当前选中的 N 个元素（…）：」前缀 */
function inlinePromptOf(store: ReturnType<typeof createCanvasStore>, action: InlineQuickAction) {
  const document = store.getDocument()
  const selectedIds = store.getSnapshot().selectedIds
  const labels = describeElements(document, selectedIds).slice(0, 4).join('、')
  return `针对当前选中的 ${selectedIds.length} 个元素（${labels}）：${action.prompt}`
}

describe('未命中规则的指令如实说明离线演示的范围', () => {
  it('空白画布上：回复说明支持范围与切换入口，不调用任何工具', async () => {
    const prompts = ['把这段文字翻译成英文', '帮我把这个按钮改成蓝色', '写一首关于秋天的诗', '你好']
    for (const prompt of prompts) {
      const { store, harness } = makeSetup()
      const turn = await runTurn(harness, prompt)

      expect(turn.tools, prompt).toEqual([])
      expect(turn.text, prompt).toContain('离线演示不支持这条指令')
      expect(turn.text, prompt).toContain('画布没有改动')
      expect(turn.text, prompt).toContain('当前是 Mock 模式')
      expect(turn.text, prompt).toContain(MOCK_DEMO_SCOPE)
      expect(turn.text, prompt).toContain(MOCK_SWITCH_HINT)
      for (const keyword of SCOPE_KEYWORDS) expect(turn.text, prompt).toContain(keyword)
      expect(Object.keys(store.getDocument().elements), prompt).toHaveLength(0)
    }
  })

  it('非空画布上：不再追加与输入无关的流程，画布逐字段保持不变', async () => {
    const { store, harness } = makeSetup({
      document: seed([rectangle('el-id-order', '订单处理', 200, 200)]),
    })
    const before = JSON.stringify(store.getDocument().elements)

    const turn = await runTurn(harness, '把选中的节点改成圆角，并换一种更活泼的配色')

    expect(turn.tools).toEqual([])
    expect(turn.text).toContain('离线演示不支持这条指令')
    expect(JSON.stringify(store.getDocument().elements)).toBe(before)
  })
})

describe('流程类请求的标题取自输入主题', () => {
  it('主题流程：标题即输入主题，三个步骤是占位并在回复里说明', async () => {
    const cases: readonly (readonly [string, string])[] = [
      ['画一个电商下单流程，包含支付和发货', '电商下单流程'],
      ['请帮我画一个用户登录与双因素鉴权流程图', '用户登录与双因素鉴权流程图'],
      ['请绘制结构清晰的流程图：画一个订单履约流程图', '订单履约流程图'],
      ['请生成用户注册主流程图', '用户注册主流程图'],
      ['绘制电商订单支付清算与履约发货流程图', '电商订单支付清算与履约发货流程图'],
      ['绘制审批流图', '审批流图'],
    ]
    for (const [prompt, expectedTitle] of cases) {
      const { store, harness } = makeSetup()
      const turn = await runTurn(harness, prompt)

      expect(turn.tools, prompt).toEqual(['create_elements'])
      expect(titleOf(store), prompt).toBe(expectedTitle)
      expect(Object.keys(store.getDocument().elements), prompt).toHaveLength(6)
      expect(turn.text, prompt).toContain(`「${expectedTitle}」`)
      expect(turn.text, prompt).toContain('占位')
      expect(turn.text, prompt).toContain('真实模型')
    }
  })

  it('只说要流程、没给主题时回落到通用示例标题', async () => {
    const generic = makeSetup()
    await runTurn(generic.harness, '画个流程图')
    expect(titleOf(generic.store)).toBe('示例流程')

    const example = makeSetup()
    await runTurn(example.harness, '生成示例')
    expect(titleOf(example.store)).toBe('Mock 示例流程')
  })

  it('「生成示例流程图」仍是内置示例，回复说明当前是离线演示及其范围', async () => {
    const { store, harness } = makeSetup()
    const turn = await runTurn(harness, '生成示例流程图')

    expect(turn.tools).toEqual(['create_elements'])
    expect(titleOf(store)).toBe('Mock 示例流程')
    const shapeTexts = elementsOf(store)
      .filter((element): element is ShapeElement => element.type === 'shape')
      .map((element) => element.text)
    expect(shapeTexts).toEqual(['用户指令', 'Agent 推理', '画布更新'])
    expect(turn.text).toContain('已创建离线示例流程')
    expect(turn.text).toContain('矩形「用户指令」 → 矩形「Agent 推理」 → 矩形「画布更新」')
    expect(turn.text).toContain('当前是离线演示')
    expect(turn.text).toContain(MOCK_DEMO_SCOPE)
  })

  it('非空画布上的流程请求追加在既有内容下方，回复带落点', async () => {
    const { store, harness } = makeSetup({
      document: seed([rectangle('el-id-order', '订单处理', 200, 200)]),
    })
    const existingBottom = 200 + 80

    const turn = await runTurn(harness, '继续在下方绘制风控二次核验流程图')

    expect(turn.tools).toEqual(['create_elements'])
    expect(titleOf(store)).toBe('风控二次核验流程图')
    // 连线是跟随两端的元数据（坐标恒为 0,0），只有节点参与落点判断
    const appendedNodes = elementsOf(store).filter(
      (element) => element.id !== 'el-id-order' && element.type !== 'connector',
    )
    expect(appendedNodes).toHaveLength(4)
    for (const element of appendedNodes) {
      expect(element.position.y).toBeGreaterThanOrEqual(existingBottom + 90)
    }
    const title = appendedNodes.find((element) => element.type === 'text')
    expect(turn.text).toContain(`y=${title?.position.y}`)
    expect(turn.text).toContain('占位')
  })
})

describe('全部回复分支只用元素名称指代元素', () => {
  /** 一个回复分支场景：返回分支名、回复文本，以及这条回复可能涉及的元素 ID */
  async function collectBranchReplies(): Promise<
    ReadonlyArray<{ readonly name: string; readonly text: string; readonly ids: readonly string[] }>
  > {
    const replies: Array<{ name: string; text: string; ids: string[] }> = []
    const record = async (
      name: string,
      store: ReturnType<typeof createCanvasStore>,
      harness: AgentHarness,
      prompt: string,
      idsBefore: readonly string[] = [],
    ) => {
      const turn = await runTurn(harness, prompt)
      replies.push({
        name,
        text: turn.text,
        ids: [...new Set([...idsBefore, ...Object.keys(store.getDocument().elements)])],
      })
    }

    // 版本总结：报告原文 + 涉及的存活元素
    {
      const { store, harness } = makeSetup()
      for (const [index, element] of [
        rectangle('el-id-request', '需求输入口', 100, 140),
        rectangle('el-id-gateway', '审批网关', 340, 140),
      ].entries()) {
        store.applyTransaction({
          id: `tx-${index}`,
          origin: 'user',
          actorId: 'local-user-1',
          episode: `ep-${index}`,
          hlc: { physical: Date.now() - (2 - index) * 1000, counter: 1 },
          operations: [{ kind: 'create', element }],
        })
      }
      await record('版本总结', store, harness, '总结一下当前谁改了什么')
    }

    // 体检只读：报告摘要、问题明细与问题元素
    {
      const { store, harness } = makeSetup({
        document: seed([
          rectangle('el-id-isolated', '孤立节点', 100, 140),
          rectangle('el-id-blank', '', 520, 420),
        ]),
      })
      await record('体检只读', store, harness, '帮我体检一下画布')
    }

    // 体检并修复：受影响元素
    {
      const { store, harness } = makeSetup({
        document: seed([
          rectangle('el-id-unnamed', '', 100, 140),
          rectangle('el-id-review', '校验阶段', 120, 150),
          rectangle('el-id-ship', '发布上线', 420, 140),
        ]),
      })
      await record('体检修复', store, harness, '帮我体检画布并自动修复问题')
    }

    // 画布现状与选区 / @ 提及问答
    {
      const { store, harness } = makeSetup({
        document: seed([rectangle('el-id-asked', '待解释的节点', 200, 200)]),
        mentionedIds: ['el-id-asked'],
      })
      await record('@ 提及问答', store, harness, '请解释这些元素')
    }
    {
      const { store, harness } = makeSetup({
        document: seed([
          rectangle('el-id-pick', '被选中的节点', 200, 200),
          rectangle('el-id-rest', '未选中的节点', 500, 200),
        ]),
      })
      store.setSelection(['el-id-pick'])
      await record('选区问答', store, harness, '解释选中元素的内容')
      store.setSelection([])
      await record('画布概览', store, harness, '介绍下当前画布有哪些元素')
    }
    {
      const { store, harness } = makeSetup()
      await record('空画布问答', store, harness, '当前画布有什么元素？')
    }

    // 显式删除：元素删除后取不到名称，回复用的是删除前记下的名称
    {
      const { store, harness } = makeSetup({
        document: seed([rectangle('el-id-draft', '废弃草稿', 200, 200)]),
      })
      store.setSelection(['el-id-draft'])
      await record('删除', store, harness, '请删除选中的元素', ['el-id-draft'])
    }

    // 连线、整理、搜索
    {
      const { store, harness } = makeSetup({
        document: seed([
          rectangle('el-id-step-1', '步骤一', 100, 140),
          rectangle('el-id-step-2', '步骤二', 340, 140),
          rectangle('el-id-step-3', '步骤三', 580, 140),
        ]),
      })
      store.setSelection(['el-id-step-1', 'el-id-step-2', 'el-id-step-3'])
      await record('连线', store, harness, '帮我连接选中的节点')
      await record('整理', store, harness, '把元素纵向排列整理')
      await record('搜索', store, harness, '搜索 步骤三')
    }

    // 结构化场景与场景放不下时的回退追加
    {
      const { store, harness } = makeSetup()
      await record('场景', store, harness, '画一条产品发布时间线')
      await record('场景回退追加', store, harness, '画一个核心模块思维导图')
    }

    // 流程类请求与未命中规则
    {
      const { store, harness } = makeSetup()
      await record('示例流程', store, harness, '生成示例流程图')
      await record('主题流程', store, harness, '画一个电商下单流程，包含支付和发货')
      await record('未命中规则', store, harness, '你好')
    }

    // 就地微调三个快捷项
    {
      const { store, harness } = makeSetup({
        document: seed([
          rectangle('el-id-long', '这是一段很长的节点说明，需要精简，还有第二句。', 200, 200),
          note('el-id-caption', '一段较长的自由文本说明文字', 200, 320),
        ]),
      })
      store.setSelection(['el-id-long', 'el-id-caption'])
      await record('精简文案', store, harness, inlinePromptOf(store, quickAction('condense-text')))
      await record(
        '统一排版风格',
        store,
        harness,
        inlinePromptOf(store, quickAction('unify-style')),
      )
      await record(
        '扩展关联节点',
        store,
        harness,
        inlinePromptOf(store, quickAction('extend-related')),
      )
    }

    return replies
  }

  it('每个回复分支的文本都不含元素 ID 与内部说法', async () => {
    const replies = await collectBranchReplies()

    // 逐个分支都跑到了，且都给出了回复
    expect(replies.map((reply) => reply.name)).toEqual([
      '版本总结',
      '体检只读',
      '体检修复',
      '@ 提及问答',
      '选区问答',
      '画布概览',
      '空画布问答',
      '删除',
      '连线',
      '整理',
      '搜索',
      '场景',
      '场景回退追加',
      '示例流程',
      '主题流程',
      '未命中规则',
      '精简文案',
      '统一排版风格',
      '扩展关联节点',
    ])
    for (const reply of replies) expect(reply.text, `${reply.name}：应有回复`).not.toBe('')

    for (const reply of replies) {
      expect(reply.text, `${reply.name}：不应出现元素 ID`).not.toContain('el-id-')
      expect(reply.text, `${reply.name}：不应出现内部说法`).not.toMatch(INTERNAL_TERMS_RE)
      for (const id of reply.ids) {
        expect(reply.text, `${reply.name}：不应出现元素 ${id}`).not.toContain(id)
      }
    }
  })

  it('各分支用元素名称（必要时带方位或序号）指代元素', async () => {
    const replies = await collectBranchReplies()
    const textOf = (name: string): string => {
      const reply = replies.find((item) => item.name === name)
      if (reply === undefined) throw new Error(`缺少分支 ${name}`)
      return reply.text
    }

    expect(textOf('版本总结')).toContain('涉及存活元素：矩形「需求输入口」、矩形「审批网关」')
    expect(textOf('@ 提及问答')).toBe(
      '针对提及的 1 个画布元素：\n- 矩形「待解释的节点」\n\n离线演示只能列出元素名称，无法解释或改写内容；' +
        `${MOCK_SWITCH_HINT}。`,
    )
    expect(textOf('选区问答')).toContain('当前选中了 1 个画布元素：\n- 矩形「被选中的节点」')
    expect(textOf('删除')).toContain('移除元素：矩形「废弃草稿」')
    expect(textOf('连线')).toContain(
      '矩形「步骤一」 → 矩形「步骤二」、矩形「步骤二」 → 矩形「步骤三」',
    )
    expect(textOf('搜索')).toContain('找到 1 个匹配「步骤三」的元素：矩形「步骤三」')
    // 体检与检索的结果原文按元素 ID 逐条列出，回复改用自己的说法
    expect(textOf('体检只读')).toContain('可在执行记录中点击定位问题元素')
    expect(textOf('体检只读')).toContain('空白图形')
    expect(textOf('搜索')).not.toContain('(')
  })
})

describe('就地微调快捷项在离线演示下的效果', () => {
  const LONG_TEXT = '这是一段很长的节点说明，需要精简，还有第二句。'

  it('精简文案：文字截短为第一句，画布上的节点文字随之变化', async () => {
    const { store, harness } = makeSetup({
      document: seed([rectangle('el-id-long', LONG_TEXT, 200, 200)]),
    })
    store.setSelection(['el-id-long'])

    const turn = await runTurn(harness, inlinePromptOf(store, quickAction('condense-text')))

    expect(turn.tools).toEqual(['update_elements'])
    const shape = store.getDocument().elements['el-id-long']
    expect(shape?.type === 'shape' ? shape.text : '').toBe('这是一段很长的节点说明')
    // 回复里用的是修改后的名称，即节点上现在显示的文字
    expect(turn.text).toContain('已精简 1 个元素的文字：矩形「这是一段很长的节点说明」')
    expect(turn.text).toContain('没有改写措辞')
  })

  it('精简文案：单句超过 16 字时截到 16 字并加省略号', async () => {
    const { store, harness } = makeSetup({
      document: seed([rectangle('el-id-long', '请帮我润色当前选中元素的文案并补充背景', 200, 200)]),
    })
    store.setSelection(['el-id-long'])

    const turn = await runTurn(harness, inlinePromptOf(store, quickAction('condense-text')))

    expect(turn.tools).toEqual(['update_elements'])
    const shape = store.getDocument().elements['el-id-long']
    // 原句 19 个字：保留前 16 个字再加省略号
    expect(shape?.type === 'shape' ? shape.text : '').toBe('请帮我润色当前选中元素的文案并补…')
  })

  it('精简文案：文字已经足够短时不改动画布，并说明需要真实模型', async () => {
    const { store, harness } = makeSetup({
      document: seed([rectangle('el-id-short', '用户指令', 200, 200)]),
    })
    store.setSelection(['el-id-short'])
    const before = JSON.stringify(store.getDocument().elements)

    const turn = await runTurn(harness, inlinePromptOf(store, quickAction('condense-text')))

    expect(turn.tools).toEqual([])
    expect(JSON.stringify(store.getDocument().elements)).toBe(before)
    expect(turn.text).toContain('矩形「用户指令」 没有可以再删减的文字')
    expect(turn.text).toContain('画布没有改动')
    expect(turn.text).toContain(MOCK_SWITCH_HINT)
  })

  it('扩展关联节点：不改动画布，明确说明需要真实模型', async () => {
    const { store, harness } = makeSetup({
      document: seed([rectangle('el-id-node', '订单处理', 200, 200)]),
    })
    store.setSelection(['el-id-node'])
    const before = JSON.stringify(store.getDocument().elements)

    const turn = await runTurn(harness, inlinePromptOf(store, quickAction('extend-related')))

    expect(turn.tools).toEqual([])
    expect(JSON.stringify(store.getDocument().elements)).toBe(before)
    expect(turn.text).toContain('「扩展关联节点」')
    expect(turn.text).toContain('离线演示做不到')
    expect(turn.text).toContain('画布没有改动')
    expect(turn.text).toContain(MOCK_SWITCH_HINT)
  })

  it('统一排版风格：图形统一为第一个所选图形的尺寸与同一套配色，文本统一字号', async () => {
    const first = rectangle('el-id-first', '第一个图形', 100, 140)
    const second: ShapeElement = {
      ...rectangle('el-id-second', '第二个图形', 400, 140),
      size: { width: 90, height: 40 },
      style: { fill: '#fecaca', stroke: '#dc2626', color: '#450a0a' },
    }
    const caption = note('el-id-caption', '一段说明文字', 100, 300)
    const { store, harness } = makeSetup({
      document: seed([first, second, caption]),
    })
    store.setSelection(['el-id-first', 'el-id-second', 'el-id-caption'])

    const turn = await runTurn(harness, inlinePromptOf(store, quickAction('unify-style')))

    expect(turn.tools).toEqual(['update_elements'])
    const elements = store.getDocument().elements
    expect(elements['el-id-second']?.size).toEqual(first.size)
    expect(elements['el-id-first']?.size).toEqual(first.size)
    for (const id of ['el-id-first', 'el-id-second']) {
      const shape = elements[id]
      expect(shape?.style, id).toMatchObject({
        fill: '#eef6ff',
        stroke: '#7fb0e3',
        color: '#1e3a5f',
      })
    }
    expect(elements['el-id-caption']?.style).toMatchObject({ fontSize: 16 })
    // 文字色不写死：文本元素继续跟随画布主题
    expect(elements['el-id-caption']?.style).not.toHaveProperty('color')
    expect(turn.text).toContain('已统一 3 个元素的排版风格')
    expect(turn.text).toContain('「海洋蓝」')
  })

  it('统一排版风格：已经符合规则时不改动画布，并说明还需要真实模型', async () => {
    const { store, harness } = makeSetup({
      document: seed([rectangle('el-id-node', '订单处理', 200, 200)]),
    })
    store.setSelection(['el-id-node'])
    await runTurn(harness, inlinePromptOf(store, quickAction('unify-style')))
    const afterFirst = JSON.stringify(store.getDocument().elements)

    const second = await runTurn(harness, inlinePromptOf(store, quickAction('unify-style')))

    expect(second.tools).toEqual([])
    expect(JSON.stringify(store.getDocument().elements)).toBe(afterFirst)
    expect(second.text).toContain('已经符合这套规则')
    expect(second.text).toContain(MOCK_SWITCH_HINT)
  })

  it('没有选中元素时提示先选中，不调用工具', async () => {
    const { harness } = makeSetup()

    const turn = await runTurn(harness, quickAction('condense-text').prompt)

    expect(turn.tools).toEqual([])
    expect(turn.text).toContain('请先选中要微调的元素')
  })

  it('快捷项的识别：整句相同或带选中前缀都能识别，其它指令不会误判', () => {
    const action = quickAction('condense-text')
    expect(matchInlineQuickAction(action.prompt)).toBe(action)
    expect(
      matchInlineQuickAction(`针对当前选中的 1 个元素（矩形「订单」）：${action.prompt}`),
    ).toBe(action)
    expect(matchInlineQuickAction('针对元素 文本「标题」：' + action.prompt)).toBe(action)
    expect(matchInlineQuickAction('解释一下精简文案的好处')).toBeUndefined()
    expect(
      matchInlineQuickAction('请统一优化所选元素的尺寸、间距与配色层次。并且补充连线'),
    ).toBeUndefined()
  })
})

describe('@ 提及组合后的指令与离线规划器的正则仍然匹配', () => {
  it('带 @ 提及的删除与排布指令照常命中对应分支', async () => {
    const document = seed([
      rectangle('el-id-draft', '废弃草稿', 100, 140),
      rectangle('el-id-keep', '保留节点', 400, 140),
    ])
    const labels = describeElements(document, ['el-id-draft', 'el-id-keep'])

    const deleteSetup = makeSetup({ document, mentionedIds: ['el-id-draft'] })
    const deletePrompt = composePromptWithContext({
      text: '删除',
      mentionedElements: [{ id: 'el-id-draft', label: labels[0]!, type: 'shape' }],
    })
    expect(deletePrompt).toBe('针对元素 矩形「废弃草稿」：删除')
    const deleteTurn = await runTurn(deleteSetup.harness, deletePrompt)
    expect(deleteTurn.tools).toEqual(['delete_elements'])
    expect(deleteSetup.store.getDocument().elements['el-id-draft']).toBeUndefined()
    expect(deleteSetup.store.getDocument().elements['el-id-keep']).toBeDefined()
    expect(deleteTurn.text).toContain('矩形「废弃草稿」')

    const arrangeSetup = makeSetup({
      document,
      mentionedIds: ['el-id-draft', 'el-id-keep'],
    })
    const arrangePrompt = composePromptWithContext({
      text: '纵向排成一列对齐',
      skill: findCanvasSkill('tidy-layout'),
      mentionedElements: [
        { id: 'el-id-draft', label: labels[0]!, type: 'shape' },
        { id: 'el-id-keep', label: labels[1]!, type: 'shape' },
      ],
    })
    const arrangeTurn = await runTurn(arrangeSetup.harness, arrangePrompt)
    expect(arrangeTurn.tools).toEqual(['arrange_elements'])
    expect(arrangeTurn.text).not.toContain('el-id-')
  })
})
