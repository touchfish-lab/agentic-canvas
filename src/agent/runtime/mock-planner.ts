import { hasFlowCycle } from '../../canvas/layout/dagArrange'
import { directedConnectors } from '../../canvas/layout/connectorDirection'
import { containers, containsChild, layoutCards } from '../../canvas/layout/spatial'
/**
 * 离线智能动态规划器：为默认 Mock Runtime 提供真实画布感知、工具联动与避让排布能力。
 *
 * 所有回复均通过真实 ToolCall → ToolRegistry → CanvasStore 链路读写状态，
 * 根据真实返回结果动态决定后续修复或文字说明，不修改任何共享接口协议。
 *
 * 默认模式下的首次体验必须诚实（issue #149）：离线演示能做什么就说什么，做不到就告诉用户
 * 怎么切换到真实模型；回复一律用元素名称指代元素，不输出元素 ID 与内部术语。
 */

import { describeElements, formatElementNameList } from '../../canvas/elementDisplayName'
import { CANVAS_COLOR_PRESETS } from '../../canvas/renderer/theme'
import type {
  CanvasDocument,
  CanvasElement,
  ConnectorElement,
  ShapeElement,
} from '../../shared/element'
import { boundingBoxCenter, computeBoundingBox, findNearestElement } from '../../shared/geometry'
import type { CanvasStoreSnapshot } from '../../shared/store'
import type { ToolCall, ToolExecutionResult } from '../../shared/tool-protocol'
import { isReadOnlyToolName } from '../../tools/read-only'
import type { InspectCanvasOutput } from '../../tools/builtin/inspect-canvas'
import { instructionWithoutReference } from '../referenceAttachment'
import {
  CAPSULE_OVERLAP_INPUT,
  CAPSULE_REPAIR_INPUT,
  composePromptWithContext,
  findCanvasSkill,
} from '../skills/catalog'
import { matchInlineQuickAction } from '../skills/inlineQuickActions'
import type { MockDynamicStep, MockTurnPlanContext, MockTurnPlanner } from './mock'
import {
  allowsContextDeletion,
  contextDeletionSubject,
  matchesDeletionTarget,
  parseDeletionRequest,
  type DeletionRequest,
} from './mock-connector-delete'

export interface SmartMockPlannerDeps {
  readonly getSnapshot: () => CanvasStoreSnapshot
  /** 当前回合用户通过 @ 显式提及的元素 ID 列表 */
  readonly getMentionedIds?: (episode: string) => readonly string[] | undefined
  /** Ask 只读权限模式：禁止 Mock 规划器触发任何画布写入工具 */
  readonly readOnly?: boolean
}

type SceneTemplateChoice = 'mindmap' | 'product-mindmap' | 'comparison-table' | 'timeline'

const MAX_SAFE_ROW_WIDTH = 960
const MAX_ARRANGE_NODES = 50
const CAPSULE_OVERLAP_PROMPT = composePromptWithContext({
  text: CAPSULE_OVERLAP_INPUT,
  skill: findCanvasSkill('audit-and-fix'),
})
const CAPSULE_REPAIR_PROMPT = composePromptWithContext({
  text: CAPSULE_REPAIR_INPUT,
  skill: findCanvasSkill('audit-and-fix'),
})

/** 离线演示支持的指令范围：未命中规则的回复与起始页说明共用这一份措辞 */
export const MOCK_DEMO_SCOPE = '示例流程、时间线、对比表、思维导图，以及整理 / 体检 / 解释类指令'

/** 切换到真实模型的入口：输入区模型选择器 */
export const MOCK_SWITCH_HINT =
  '点击输入区的「Mock（离线演示）」切换到真实模型，或在菜单中配置服务商与模型'

/** 「精简文案」在离线演示下的截短上限（字数）：只保留第一句，超过这个长度再加省略号 */
const CONDENSE_MAX_LENGTH = 16

/** 「统一排版风格」在离线演示下套用的配色：与选中工具条快速换色的第一个预设一致 */
const UNIFY_COLOR_PRESET = CANVAS_COLOR_PRESETS[0]!

const RULE_ENGINE_SUGGESTION_RE =
  /(?:建议调用|请调用|请结合业务前后关系调用)\s*(?:arrange_elements|connect_elements|update_elements)/

/** 把一批元素 ID 换成用户可读名称并拼成一句话；超过 limit 个时折叠为「等 N 个元素」 */
function elementNames(document: CanvasDocument, ids: readonly string[], limit = 6): string {
  return formatElementNameList(describeElements(document, ids), limit)
}

/**
 * 元素 ID → 用户可读名称；整批一起命名，同名元素追加的方位与序号在整批内保持一致。
 * 重复出现的 ID 只算一次（一条连线的终点可能是另一条的起点）。
 */
function nameMapOf(document: CanvasDocument, ids: readonly string[]): ReadonlyMap<string, string> {
  const uniqueIds = [...new Set(ids)]
  const names = describeElements(document, uniqueIds)
  return new Map(uniqueIds.map((id, index) => [id, names[index]!] as const))
}

function visibleFreeNodes(snapshot: CanvasStoreSnapshot): CanvasElement[] {
  return Object.values(snapshot.document.elements).filter(
    (element) =>
      element.type !== 'connector' && element.type !== 'scene' && element.sceneId === undefined,
  )
}

function extractTopicLabel(rawMessage: string, fallback: string): string {
  const cleaned = rawMessage
    .replace(/^(请|帮我|麻烦|试着|能否|可以)?(生成|创建|画一个|绘制|制作|新建|整理|搜索|查找)/, '')
    .replace(/(流程图|架构图|思维导图|脑图|对比表|横评|时间线|时间轴|示意图)$/g, '')
    .trim()
  if (cleaned === '') return fallback
  return cleaned.slice(0, 18)
}

/** 离线演示自带的示例流程：标题与三个步骤都是固定的，用来演示「指令 → 推理 → 画布更新」 */
const DEMO_FLOW_TITLE = 'Mock 示例流程'
const DEMO_FLOW_STEPS: readonly [string, string, string] = ['用户指令', 'Agent 推理', '画布更新']

/** 按主题生成的示例流程：步骤只是占位，标题取自输入主题 */
const PLACEHOLDER_FLOW_STEPS: readonly [string, string, string] = [
  '需求输入',
  '处理执行',
  '结果输出',
]

/** 「流程」类措辞：离线演示会用一条三步示例流程演示建图过程（长词在前，判定「只剩措辞」时才能整段剥掉） */
const FLOW_REQUEST_RE =
  /工作流图|工作流|流程图|流程|流图|架构图|链路图|链路|拓扑图|拓扑|示意图|步骤图/

/** 只要离线演示自带示例的请求，如「生成示例流程图」「生成示例」 */
const BUILTIN_EXAMPLE_RE = /^(?:mock\s*)?示例(?:流程图?|图)?$/

/** 分句符号：主题只取到第一个分句，后面的补充说明（如「包含支付和发货」）不进标题 */
const CLAUSE_BREAK_RE = /[，,；;]/

/** 指令开头的请求用语：请 / 帮我 / 继续（在下方）画（一个）… */
const REQUEST_LEAD_RE =
  /^(?:请|麻烦|帮我|能否|能不能|可以|试着|继续|接着|再|现在|然后|马上|立即)*\s*(?:在[^，,；;。]{0,8}?)?(?:帮我|给我|替我)?(?:画|绘制|生成|创建|制作|新建|做|设计|搭建|搭|来)(?:一个|一张|一条|一份|个|张|条|份|出)?/

/**
 * 从「画一个电商下单流程，包含支付和发货」这类指令里取出流程标题（「电商下单流程」）。
 * 取不出有意义的主题（如只有「画个流程图」）时返回空串，由调用方回落到默认标题。
 */
function extractFlowTopic(message: string): string {
  let focus = message.trim()
  // 技能前缀（如「请绘制结构清晰的流程图：」）与 @ 提及前缀后面才是用户自己的话：
  // 冒号后的部分仍在说流程时，以它为准
  for (let guard = 0; guard < 4; guard += 1) {
    const separator = /[：:]/.exec(focus)
    if (separator === null) break
    const tail = focus.slice(separator.index + separator[0].length).trim()
    if (tail === '' || !FLOW_REQUEST_RE.test(tail)) break
    focus = tail
  }

  // 只取到第一个带「流程」类措辞的分句为止，后面的补充说明不进标题
  const clauses = focus.split(CLAUSE_BREAK_RE)
  let topic = focus
  for (let index = 0; index < clauses.length; index += 1) {
    const prefix = clauses.slice(0, index + 1).join('，')
    if (FLOW_REQUEST_RE.test(prefix)) {
      topic = prefix
      break
    }
  }

  return cleanFlowTopic(topic)
}

/** 去掉请求用语、句末语气词与冒号后的内容；只剩「流程图」这类空泛措辞时视为没有主题 */
function cleanFlowTopic(raw: string): string {
  const topic = raw
    .replace(REQUEST_LEAD_RE, '')
    .split(/[：:]/)[0]!
    .replace(/[？?！!。.\s]+$/, '')
    .replace(/(吗|呢|吧|一下)+$/, '')
    .trim()
  if (
    topic.replace(FLOW_REQUEST_RE, '').replace(/^(?:一个|一张|一条|一份|个|张|条|份)$/, '') === ''
  ) {
    return ''
  }
  return Array.from(topic).slice(0, 18).join('')
}

/** 「精简文案」在离线演示下的处理：只保留第一句，超过上限再加省略号；没有文字时返回空串 */
function condenseText(text: string): string {
  const trimmed = text.trim()
  if (trimmed === '') return ''
  const firstClause = trimmed.split(/[，,。；;！!？?\n]/)[0]!.trim()
  const chars = Array.from(firstClause)
  return chars.length > CONDENSE_MAX_LENGTH
    ? `${chars.slice(0, CONDENSE_MAX_LENGTH).join('')}…`
    : firstClause
}

/** 「统一排版风格」在离线演示下套用的统一字号 */
const UNIFY_FONT_SIZE = 16

/** 文本元素当前生效的字号：未指定时与渲染层一致按 14 计 */
function effectiveFontSize(element: CanvasElement): number {
  const fontSize = element.style.fontSize
  return typeof fontSize === 'number' ? fontSize : 14
}

/** 就地微调快捷项生成的一条修改（update_elements 的入参） */
interface QuickActionUpdate {
  readonly elementId: string
  readonly text?: string
  readonly size?: { readonly width: number; readonly height: number }
  readonly style?: Readonly<Record<string, unknown>>
}

/** 「精简文案」的可执行修改：只收录截短后确实变短的元素 */
function condenseUpdates(targets: readonly CanvasElement[]): QuickActionUpdate[] {
  const updates: QuickActionUpdate[] = []
  for (const element of targets) {
    if (element.type !== 'text' && element.type !== 'shape') continue
    const condensed = condenseText(element.text)
    if (condensed !== '' && condensed !== element.text) {
      updates.push({ elementId: element.id, text: condensed })
    }
  }
  return updates
}

/**
 * 「统一排版风格」的可执行修改：图形统一为第一个所选图形的尺寸与同一套配色，文本统一字号。
 * 已经符合规则的元素不收录，避免生成没有任何变化的修改。
 */
function unifyUpdates(targets: readonly CanvasElement[]): QuickActionUpdate[] {
  const updates: QuickActionUpdate[] = []
  const shapes = targets.filter((item): item is ShapeElement => item.type === 'shape')
  const size = shapes[0]?.size
  const palette = {
    fill: UNIFY_COLOR_PRESET.fill,
    stroke: UNIFY_COLOR_PRESET.stroke,
    color: UNIFY_COLOR_PRESET.color,
  }
  for (const shape of shapes) {
    const sameSize =
      size !== undefined && shape.size.width === size.width && shape.size.height === size.height
    const samePalette =
      shape.style.fill === palette.fill &&
      shape.style.stroke === palette.stroke &&
      shape.style.color === palette.color
    if (sameSize && samePalette) continue
    updates.push({
      elementId: shape.id,
      ...(sameSize || size === undefined ? {} : { size }),
      ...(samePalette ? {} : { style: palette }),
    })
  }
  for (const element of targets) {
    if (element.type !== 'text' || effectiveFontSize(element) === UNIFY_FONT_SIZE) continue
    updates.push({ elementId: element.id, style: { fontSize: UNIFY_FONT_SIZE } })
  }
  return updates
}

/** 空白画布上第一组内容的起始 y */
const FIRST_ROW_BASE_Y = 70

/** 追加的一组内容与既有内容(或画板下边缘)之间的间距 */
const APPEND_GAP = 96

/** 追加的一组内容的总高度: 标题 40 + 标题与步骤框间距 90 + 步骤框 84, 与 buildFlowElementsPayload 的版式一致 */
const APPEND_GROUP_HEIGHT = 214

/**
 * 追加内容的起始 y: 既有内容底部再留一段间距。
 *
 * 边界策略(issue #146): Agent 创建的内容允许超出画板, 不像用户拖拽那样夹取在画板内。
 * 画板放不下时若强行夹取, 新内容只能压在既有内容上; 超出画板的内容改由工作台保证可见
 * (画板不裁剪溢出内容、一轮生成结束后视图跟随、「适应」按内容缩放)。
 *
 * 唯一的边界规则是「不骑跨」: 一组内容要么完整留在画板内, 要么完整落在画板下方。
 * 按常规间距它恰好横跨画板下边缘(标题在画板内、步骤框在画板外)时, 整组下移到画板之下。
 */
export function computeNextVerticalBaseY(
  snapshot: CanvasStoreSnapshot,
  canvasHeight = 800,
): number {
  const nodes = Object.values(snapshot.document.elements).filter(
    (element) => element.type !== 'connector' && element.type !== 'scene',
  )
  if (nodes.length === 0) return FIRST_ROW_BASE_Y
  let maxBottom = 0
  for (const node of nodes) {
    const box = computeBoundingBox(node.position, node.size)
    if (box.y + box.height > maxBottom) {
      maxBottom = box.y + box.height
    }
  }
  const baseY = Math.max(FIRST_ROW_BASE_Y, Math.round(maxBottom + APPEND_GAP))
  const straddlesArtboardBottom = baseY < canvasHeight && baseY + APPEND_GROUP_HEIGHT > canvasHeight
  return straddlesArtboardBottom ? canvasHeight + APPEND_GAP : baseY
}

function buildFlowElementsPayload(
  title: string,
  steps: readonly [string, string, string],
  baseY: number,
  isDefaultBlank: boolean,
): Readonly<Record<string, unknown>> {
  const shapeY = baseY + 130
  return {
    elements: [
      {
        kind: 'text',
        tempId: 'tmp-title',
        position: { x: 400, y: baseY },
        size: { width: 400, height: 40 },
        text: title,
        // 标题不写死文字色：缺省时由渲染层回退到当前画布视觉主题的文字色，深浅预设下都可读
        style: { fontSize: 18, textAlign: 'center' },
      },
      {
        kind: 'shape',
        shapeKind: 'rectangle',
        tempId: 'tmp-step-1',
        position: { x: 160, y: shapeY },
        size: { width: 200, height: 84 },
        text: steps[0],
        style: { fill: '#e8f2ef', stroke: '#b7cfc7', color: '#24312e' },
      },
      {
        kind: 'shape',
        shapeKind: 'rectangle',
        tempId: 'tmp-step-2',
        position: { x: 500, y: shapeY },
        size: { width: 200, height: 84 },
        text: steps[1],
        style: { fill: '#e8f2ef', stroke: '#b7cfc7', color: '#24312e' },
      },
      {
        kind: 'shape',
        shapeKind: 'rectangle',
        tempId: 'tmp-step-3',
        position: { x: 840, y: shapeY },
        size: { width: 200, height: 84 },
        text: steps[2],
        style: { fill: '#e8f2ef', stroke: '#b7cfc7', color: '#24312e' },
      },
      {
        kind: 'connector',
        tempId: 'tmp-link-1',
        fromTempId: 'tmp-step-1',
        toTempId: 'tmp-step-2',
        style: { stroke: isDefaultBlank ? '#9aa6a3' : '#7a8f89', arrowEnd: true },
      },
      {
        kind: 'connector',
        tempId: 'tmp-link-2',
        fromTempId: 'tmp-step-2',
        toTempId: 'tmp-step-3',
        style: { stroke: isDefaultBlank ? '#9aa6a3' : '#7a8f89', arrowEnd: true },
      },
    ],
  }
}

/** 图名仅用于选择示例类型。礼貌用语本身不是创建动作，查找和说明也可能提到连线、排版。 */
function matchDomainRequest(message: string) {
  const chart =
    /(?<bracket>晋级树|晋级图|对阵图|赛程图)|(?<swimlane>泳道图|旅程图)|路线图|roadmap|排期时间线/iu.exec(
      message,
    )
  if (!chart?.groups) return
  const layout = chart.groups.bracket ? 'bracket' : chart.groups.swimlane ? 'swimlane' : 'roadmap'

  const request = message.replace(/^(?:请|麻烦|能否|能不能|可以|能)?\s*(?:帮我|给我|为我)?\s*/u, '')
  if (/^(?:暂时|先)?(?:不要|不必|不需要|暂不|无需|别|禁止)/u.test(request)) {
    return { action: 'skip' } as const
  }
  if (/^(?:按关键词|用语义|混合)?(?:搜索|查找|定位|找一下|找出)/u.test(request)) {
    const query = extractSearchQuery(request)
    const suffix = query.slice(query.indexOf(chart[0]) + chart[0].length)
    const target = suffix.match(/^\s*[中里上]的\s*(.+)$/u)?.[1]
    return { action: 'search', query: target ?? query } as const
  }
  const draw =
    /^(?:生成|绘制|制作|创建|新建|画(?!布)|做(?!什么))/u.test(request) ||
    /^(?:请|麻烦)?\s*(?:给我|来)\s*一?[张份个]/u.test(message)
  const politeRequest = /^(?:能否|能不能|可以|能)\s*(?:帮我|给我|为我)/u.test(message)
  if (
    (!politeRequest && /[吗呢？?][？?]?$/u.test(request)) ||
    (!draw && /怎么|如何|是否|为什么|为何|解释|看看|介绍|有哪些|请问/u.test(message))
  )
    return { action: 'read' } as const
  if (draw && !/修改|更新|删除/.test(request)) return { action: 'create', layout } as const
  return { action: 'other' } as const
}

function detectSceneTemplate(message: string): SceneTemplateChoice | undefined {
  if (/对比表|横评|参数对比|多产品对比/.test(message)) return 'comparison-table'
  if (/时间线|时间轴|里程碑|发展史/.test(message)) return 'timeline'
  if (/思维导图|脑图|信息架构|知识图谱/.test(message)) return 'mindmap'
  if (/产品结构|规格说明/.test(message)) return 'product-mindmap'
  return undefined
}

function buildSceneInput(
  template: SceneTemplateChoice,
  rawMessage: string,
): Readonly<Record<string, unknown>> {
  const topic = extractTopicLabel(rawMessage, '画布主题方案')
  if (template === 'comparison-table') {
    return {
      template: 'comparison-table',
      title: `${topic}方案对比`,
      subtitle: '关键维度横向评估',
      columns: ['评估维度', '方案 A', '方案 B'],
      rows: [
        ['核心能力', '高扩展架构', '轻量离线模式'],
        ['协同体验', '实时多人同步', '局部快速响应'],
        ['推荐场景', '多轮复杂协作', '单机快速验证'],
      ],
      note: '以上数据由离线规划器根据当前结构模板生成',
    }
  }
  if (template === 'timeline') {
    return {
      template: 'timeline',
      title: `${topic}演进时间线`,
      subtitle: '阶段里程碑规划',
      events: [
        { year: '阶段一', title: '基础构建', detail: '确立数据结构与核心渲染引擎' },
        { year: '阶段二', title: '协议打通', detail: '接入统一工具调用与事务归因' },
        { year: '阶段三', title: '智能协同', detail: '实现上下文压缩、检索与多端联动' },
      ],
    }
  }
  if (template === 'mindmap') {
    return {
      template: 'mindmap',
      title: `${topic}思维导图`,
      subtitle: '核心模块与关键脉络拆解',
      root: topic,
      layout: 'balanced',
      branches: [
        {
          label: '核心目标',
          children: [{ label: '问题界定与业务边界' }, { label: '关键指标与验收标准' }],
        },
        {
          label: '架构设计',
          children: [{ label: '模块职责与数据流转' }, { label: '协议约束与异常兜底' }],
        },
        {
          label: '交互体验',
          children: [{ label: '上下文感知与快捷操作' }, { label: '视觉层级与反馈闭环' }],
        },
        {
          label: '质量与协同',
          children: [{ label: '多端同步与归因追溯' }, { label: '自动化测试与持续演进' }],
        },
      ],
    }
  }
  return {
    template: 'product-mindmap',
    title: `${topic}结构导图`,
    root: topic,
    branches: [
      { label: '核心输入', detail: '自然语言指令与选中上下文' },
      { label: '工具执行', detail: '原子事务校验与画布更新' },
      { label: '协同归因', detail: '本地、远端与 Agent 分源记录' },
    ],
    specs: [
      { label: '运行方式', value: '本地离线规划' },
      { label: '输出规范', value: '原子事务写入' },
    ],
  }
}

function extractSearchQuery(message: string): string {
  const stripped = message
    .replace(/^(请|帮我|麻烦)?(按关键词|用语义|混合)?(搜索|查找|定位|找一下|找出)/, '')
    .replace(/(相关的|有关的)?(元素|节点|卡片|图形|内容)$/g, '')
    .trim()
  if (stripped !== '') return stripped.slice(0, 60)
  return message.trim().slice(0, 60) || '流程'
}

function summarizeHistoryFocus(
  message: string,
): 'all' | 'who-changed-what' | 'version-summary' | 'report-copy' {
  if (/谁改|归因|协作者|贡献/.test(message)) return 'who-changed-what'
  if (/汇报|文案|周报/.test(message)) return 'report-copy'
  if (/版本|演进/.test(message)) return 'version-summary'
  return 'all'
}

function computeMissingConnections(
  snapshot: CanvasStoreSnapshot,
  preferSelection = true,
  preferredIds?: readonly string[],
): {
  readonly candidates: readonly CanvasElement[]
  readonly pairs: Array<{ readonly fromId: string; readonly toId: string }>
} {
  const elements = snapshot.document.elements
  const candidateIds =
    preferredIds !== undefined && preferredIds.length > 0 ? preferredIds : snapshot.selectedIds
  const selectedTargets = preferSelection
    ? candidateIds
        .map((id) => elements[id])
        .filter(
          (element): element is CanvasElement =>
            element !== undefined &&
            (element.type === 'text' || element.type === 'shape' || element.type === 'image') &&
            element.sceneId === undefined,
        )
    : []

  const pool =
    selectedTargets.length >= 2
      ? [...selectedTargets]
      : visibleFreeNodes(snapshot).filter((element) => element.type === 'shape')

  const sorted = [...pool].sort(
    (a, b) => a.position.x - b.position.x || a.position.y - b.position.y,
  )
  const existingEdges = new Set<string>()
  for (const element of Object.values(elements)) {
    if (element.type === 'connector') {
      existingEdges.add(`${element.fromId}=>${element.toId}`)
      existingEdges.add(`${element.toId}=>${element.fromId}`)
    }
  }

  const pairs: Array<{ readonly fromId: string; readonly toId: string }> = []
  for (let index = 0; index < sorted.length - 1; index += 1) {
    const current = sorted[index]!
    const next = sorted[index + 1]!
    if (!existingEdges.has(`${current.id}=>${next.id}`)) {
      pairs.push({ fromId: current.id, toId: next.id })
    }
  }
  return { candidates: sorted, pairs }
}

function pickArrangeLayout(
  message: string,
  targets: readonly CanvasElement[],
): 'grid' | 'row' | 'column' {
  if (/网格|矩阵|方阵/.test(message)) return 'grid'
  if (/纵向|竖排|垂直|一列/.test(message)) return 'column'
  const totalWidth = targets.reduce((sum, item) => sum + item.size.width + 28, 0)
  if (targets.length >= 5 || totalWidth > MAX_SAFE_ROW_WIDTH) return 'grid'
  return 'row'
}

/** 诊断只列出异常边及其端点，重排必须同时带上同一条流程的主线和旁路。 */
function* diagnosedFlows(
  nodes: readonly CanvasElement[],
  links: readonly ConnectorElement[],
  affected: readonly string[],
) {
  const incident = new Map<string, ConnectorElement[]>(nodes.map((node) => [node.id, []]))
  for (const edge of links) {
    if (edge.sceneId || !incident.has(edge.fromId) || !incident.has(edge.toId)) continue
    incident.get(edge.fromId)!.push(edge)
    incident.get(edge.toId)!.push(edge)
  }
  for (const id of affected) {
    if (!incident.has(id)) continue
    const ids = new Set([id])
    const edges: ConnectorElement[] = []
    for (const current of ids) {
      for (const edge of incident.get(current)!) {
        ids.add(edge.fromId).add(edge.toId)
        if (edge.fromId === current) edges.push(edge)
      }
      incident.delete(current)
    }
    yield { elementIds: [...ids], edges }
  }
}

function center(node: CanvasElement) {
  return boundingBoxCenter(computeBoundingBox(node.position, node.size))
}

/** 胶囊每个孤立节点只接入一个已连通的相邻节点，避免把两条独立流程串起来。 */
function attachIsolatedNodes(snapshot: CanvasStoreSnapshot, isolated: ReadonlySet<string>) {
  const linked = new Set<string>()
  for (const edge of Object.values(snapshot.document.elements)) {
    if (edge.type === 'connector' && !edge.sceneId) linked.add(edge.fromId).add(edge.toId)
  }
  const cards = layoutCards(visibleFreeNodes(snapshot))
  const anchors = cards.filter((node) => linked.has(node.id))
  if (!anchors.length) return undefined
  const pairs = []
  for (const node of cards) {
    if (node.type !== 'shape' || !isolated.has(node.id) || linked.has(node.id)) continue
    const point = center(node)
    const nearest = findNearestElement(point, anchors)!.element
    const anchor = center(nearest)
    pairs.push(
      anchor.x < point.x || (anchor.x === point.x && anchor.y < point.y)
        ? { fromId: nearest.id, toId: node.id }
        : { fromId: node.id, toId: nearest.id },
    )
  }
  return pairs
}

/** 回环中可能只有几张卡重叠，单独整理这些卡会把其余分支留在网格中间。 */
function includeOverlappingCycles(snapshot: CanvasStoreSnapshot, targets: CanvasElement[]) {
  const ids = new Set(targets.map((node) => node.id))
  const cards = layoutCards(visibleFreeNodes(snapshot))
  const links = directedConnectors(Object.values(snapshot.document.elements))
  for (const { elementIds, edges } of diagnosedFlows(cards, links, [...ids])) {
    if (!hasFlowCycle(elementIds, edges)) continue
    for (const id of elementIds) ids.add(id)
  }
  return cards.filter((card) => ids.has(card.id))
}

/** 与体检一致，每条有效中心向量投一票，避免超长折返决定整个主轴。 */
function diagnosedLayout(elements: CanvasDocument['elements'], edges: readonly ConnectorElement[]) {
  let balance = 0
  for (const edge of edges) {
    const from = center(elements[edge.fromId]!)
    const to = center(elements[edge.toId]!)
    const dx = Math.abs(to.x - from.x)
    const dy = Math.abs(to.y - from.y)
    if (Math.max(dx, dy) > 24) balance += dx >= dy ? 1 : -1
  }
  return balance >= 0 ? 'layered-lr' : 'layered-tb'
}

function planHierarchyRepairs(
  snapshot: CanvasStoreSnapshot,
  hierarchy: InspectCanvasOutput['findings'][number],
  scoped: ReadonlySet<string>,
  fromCapsule: boolean,
) {
  const plans: Array<{ elementIds: string[]; layout: string }> = []
  const pending = new Set<string>()
  const nodes = visibleFreeNodes(snapshot)
  const { elements } = snapshot.document
  const links = Object.values(elements).filter((n) => n.type === 'connector')
  const frames = [...containers(nodes)].map((id) => elements[id]!)
  const affected = hierarchy.repairElementIds ?? hierarchy.elementIds
  const seeds = affected.filter((id) => !scoped.size || scoped.has(id))
  // 胶囊传的是异常端点，旧版还会带上异常边。手动 @ 的局部指令不能扩大到未指定节点。
  const completeDiagnosis =
    fromCapsule && affected.every((id) => scoped.has(id) || elements[id]?.type === 'connector')
  let wholeFlowCycle = false
  for (const { elementIds, edges } of diagnosedFlows(nodes, links, seeds)) {
    if (scoped.size && !completeDiagnosis && elementIds.some((id) => !scoped.has(id))) {
      pending.add('请指定完整流程后再修复层级。')
      continue
    }
    if (elementIds.length > MAX_ARRANGE_NODES) {
      pending.add('流程超过 ' + MAX_ARRANGE_NODES + ' 个节点，请分段整理。')
      continue
    }
    const directed = directedConnectors(edges)
    if (directed.length !== edges.length) {
      pending.add('流程方向不明确，请核对连线箭头。')
      continue
    }
    if (
      elementIds.some((id) =>
        frames.some((frame) => frame.id === id || containsChild(frame, elements[id]!)),
      )
    ) {
      pending.add('流程涉及分区，请核对分区内的布局。')
      continue
    }
    if (hasFlowCycle(elementIds, directed)) {
      wholeFlowCycle = elementIds.length === nodes.length
      pending.add('层级中存在回路，请核对连线方向。')
      continue
    }
    plans.push({ elementIds, layout: diagnosedLayout(elements, directed) })
  }
  return { plans, pending, wholeFlowCycle }
}

/** 创建离线智能动态规划器，注入 createMockRuntimeProvider({ planTurn }) 使用。 */
export function createSmartMockPlanner(deps: SmartMockPlannerDeps): MockTurnPlanner {
  return async function* smartMockPlan(
    rawCtx: MockTurnPlanContext,
  ): AsyncGenerator<MockDynamicStep, void, void> {
    let blockedWriteInAskMode = false
    const ctx: MockTurnPlanContext =
      deps.readOnly === true
        ? {
            ...rawCtx,
            callTool: async (call) => {
              if (!isReadOnlyToolName(call.toolName)) {
                blockedWriteInAskMode = true
                return {
                  ok: false,
                  toolName: call.toolName,
                  callId: call.callId,
                  code: 'invalid_params',
                  message: '当前为 Ask 只读模式，已禁止修改画布。',
                }
              }
              return rawCtx.callTool(call)
            },
          }
        : rawCtx
    const runPlan = async function* (): AsyncGenerator<MockDynamicStep, void, void> {
      const original = instructionWithoutReference(ctx.input.message)
      if (!original && ctx.input.message.trim()) {
        yield {
          kind: 'say',
          text: '离线演示不会解析附件内容。请补充画布操作指令，或切换到已配置的模型分析文件。',
        }
        return
      }
      // 剥离 composePromptWithContext 自动拼接的「针对元素 …：」前缀，避免元素可读名（如「左上角的连线」）
      // 命中连线/排布/只读问答等意图正则而误判用户真实指令
      // 标题「风险：待确认」内部也有冒号，仅引号外的冒号结束提及前缀。
      const instruction = original.replace(/^针对元素(?:[^「：:\r\n]|「[^」\r\n]*」)+[：:]\s*/u, '')
      // 只拆分有明确动作的独立后句。保留未拆分的原始提及范围，避免把后句当成失效提及。
      const negativeDrawing =
        /^(?:请|麻烦|能否|能不能|可以|能)?\s*(?:帮我|给我|为我)?\s*(?:暂时|先)?(?:不要|不必|不需要|暂不|无需|别|禁止)\s*(?:帮我|给我|为我)?(?:生成|创建|绘制|制作|新建|画(?!布)|做(?!什么))[^，,；;。]*(?:时间线|路线图)/u.exec(
          instruction,
        )
      const next =
        negativeDrawing &&
        /^[，,；;。]\s*((?:请|麻烦)?(?:帮我)?(?:删除|移除|整理|搜索|查找|解释|介绍).+)$/u.exec(
          instruction.slice(negativeDrawing[0].length).trim(),
        )?.[1]
      if (negativeDrawing && !next) {
        yield { kind: 'say', text: '没有生成示例，画布保持不变。' }
        return
      }
      const message = next || original
      const intentMessage = next || instruction
      let callSeq = 0
      const nextCall = (toolName: string, input: Readonly<Record<string, unknown>>): ToolCall => {
        callSeq += 1
        const prefix = ctx.episode.slice(0, 8) || 'mock'
        return { callId: `mock-${prefix}-${callSeq}`, toolName, input }
      }

      // 仅识别明确的流程图指令与箭头分隔的步骤，不猜测未给出的条件。
      const chain =
        /^(?:请)?(?:画|生成|绘制)?(?:一个|一张)?(纵向|横向|竖向)?流程图[：:]\s*(.+)$/u.exec(
          intentMessage,
        )
      const stepsInOrder = chain?.[2]?.split(/→|->/u).map((step) => step.trim())
      // 流程图的步骤名称不参与删除意图判断。遇到无法确定范围的请求，先于其他写入分支返回。
      const validChain = stepsInOrder && stepsInOrder.length >= 2 && stepsInOrder.every(Boolean)
      const domainRequest = matchDomainRequest(intentMessage)
      const readOnly = domainRequest?.action === 'search' || domainRequest?.action === 'read'
      const deletion = validChain || readOnly ? undefined : parseDeletionRequest(intentMessage)
      if (deletion === 'unclear') {
        yield {
          kind: 'say',
          text: '无法确定要删除哪些连线，画布没有改动。请选中目标后发送「删除选中的连线」，或明确发送「清空连线」。',
        }
        return
      }
      const mentionedIds = (deps.getMentionedIds?.(ctx.episode) ?? []).filter(
        (id) => typeof id === 'string' && id.trim() !== '',
      )

      async function deleteReply(request: DeletionRequest): Promise<string> {
        const snapshot = deps.getSnapshot()
        const { elements } = snapshot.document
        // 先固定范围再过滤类型。提及失效或选区中没有连线时不能回退全图。
        const hasMention = mentionedIds.length > 0 || original !== instruction
        const scopedIds = hasMention ? mentionedIds : snapshot.selectedIds
        const wholeCanvas = !hasMention && scopedIds.length === 0 && request.scope === 'all'
        const candidates = wholeCanvas ? Object.keys(elements) : [...new Set(scopedIds)]
        if (
          request.subject !== undefined &&
          !allowsContextDeletion(
            request.subject,
            candidates.map((id) => elements[id]),
          )
        ) {
          return '无法确定删除范围，画布没有改动。请选中或 @ 提及目标后发送「删除选中的元素」或「删除选中的连线」。'
        }
        const deleteIds = candidates.filter((id) =>
          matchesDeletionTarget(request, elements[id], wholeCanvas, elements),
        )
        if (deleteIds.length === 0) {
          if (request.target === 'nodes' || request.target === 'shapes') {
            const name = request.target === 'nodes' ? '节点' : '图形'
            return `当前范围内没有可单独删除的${name}，画布没有改动。请选中或 @ 提及目标后再试。`
          }
          return request.target === 'connectors'
            ? '当前范围内没有可单独删除的连线。请选中或 @ 提及目标连线，或明确发送「清空连线」。'
            : '请先选中、@ 提及待删除元素，或明确说明「清空全部元素」。'
        }
        const removedNames = elementNames(snapshot.document, deleteIds)
        const result = await ctx.callTool(nextCall('delete_elements', { elementIds: deleteIds }))
        if (!result.ok) return `删除未执行：${result.message}`
        const followUp = request.pendingLinks
          ? '。本轮未执行补线，请选中需连接的节点后发送「补齐连线」。'
          : ''
        return `${result.summary ?? `已删除 ${deleteIds.length} 个元素`}。移除元素：${removedNames}${followUp}`
      }

      // 明确删除按剥离了提及名称的指令处理，元素名称中的「体检」「汇报」不能劫持这一轮。
      if (deletion) {
        yield { kind: 'say', text: await deleteReply(deletion) }
        return
      }
      if (validChain) {
        const nodes = stepsInOrder.map((text, index) => ({
          tempId: `tmp-step-${index}`,
          kind: 'shape',
          text,
          flowRole: index === 0 ? 'start' : index === stepsInOrder.length - 1 ? 'end' : 'process',
        }))
        const edges = nodes.slice(1).map((node, index) => ({
          tempId: `tmp-edge-${index}`,
          kind: 'connector',
          fromTempId: nodes[index]!.tempId,
          toTempId: node.tempId,
        }))
        const result = await ctx.callTool(
          nextCall('create_elements', {
            layout: chain?.[1] === '纵向' || chain?.[1] === '竖向' ? 'layered-tb' : 'layered-lr',
            // 先发边再发目标节点，目标闭合时已有入边，避免孤立节点先挤到首列再跳走。
            elements: nodes.flatMap((node, index) =>
              index === 0 ? [node] : [edges[index - 1]!, node],
            ),
          }),
        )
        yield {
          kind: 'say',
          text: result.ok
            ? `已按箭头顺序连接 ${nodes.length} 个步骤。`
            : `创建未成功：${result.message}`,
        }
        return
      }
      /** 一批元素的用户可读名称，拼成一句话；回复里一律用它指代元素，不输出元素 ID */
      const namesOf = (ids: readonly string[], limit = 6): string =>
        elementNames(deps.getSnapshot().document, ids, limit)

      const searchReply = async (query: string) => {
        const result = await ctx.callTool(nextCall('search_elements', { query, limit: 8 }))
        if (!result.ok) return `检索未完成：${result.message}`
        // 检索结果按名称指代，不照搬含有元素 ID 的工具原文。
        const refs = namesOf(result.affectedIds)
        return refs === ''
          ? `没有找到与「${query}」匹配的元素。`
          : `找到 ${result.affectedIds.length} 个匹配「${query}」的元素：${refs}。可在执行记录中点击名称定位到画布。`
      }
      if (domainRequest?.action === 'skip') {
        yield { kind: 'say', text: '没有生成示例，画布保持不变。' }
        return
      }
      if (domainRequest?.action === 'search') {
        yield { kind: 'say', text: `在当前画布中${await searchReply(domainRequest.query)}` }
        return
      }
      if (domainRequest?.action === 'create') {
        const domain = domainRequest.layout
        const labels =
          domain === 'bracket'
            ? [
                ...Array.from({ length: 8 }, (_, i) => '参赛席位 ' + (i + 1)),
                ...Array.from({ length: 4 }, (_, i) => '八强赛 ' + (i + 1)),
                '半决赛 A',
                '半决赛 B',
                '决赛',
              ]
            : domain === 'roadmap'
              ? [
                  '第 1–3 周 · 需求验证',
                  '第 4–6 周 · 原型验证',
                  '第 7–9 周 · 小范围试点',
                  '第 10–12 周 · 上线复盘',
                ]
              : [
                  '用户行为',
                  '了解产品',
                  '创建账号',
                  '首次操作',
                  '完成目标',
                  '再次使用',
                  '前台触点',
                  '介绍页',
                  '注册页',
                  '引导提示',
                  '结果页',
                  '消息中心',
                  '后台支持',
                  '渠道统计',
                  '身份认证',
                  '示例数据',
                  '任务记录',
                  '回访服务',
                ]
        const notes =
          domain === 'bracket'
            ? ['八强赛  /  半决赛  /  决赛 · 对阵示例，席位待确认']
            : domain === 'roadmap'
              ? ['交付 · 用户访谈报告', '风险 · 范围变更', '交付 · 试点数据', '风险 · 上线回滚']
              : ['发现', '注册', '体验', '转化', '留存']
        const elements = [
          ...notes.map((text, i) => ({ kind: 'text', tempId: 'tmp-header-' + i, text })),
          ...labels.map((text, i) => ({ kind: 'shape', tempId: 'tmp-card-' + i, text })),
        ]
        const result = await ctx.callTool(nextCall('create_elements', { layout: domain, elements }))
        yield {
          kind: 'say',
          text: result.ok ? '已创建可编辑的离线示例，内容为演示占位。' : result.message,
        }
        return
      }
      // 仅提到路线图时，不能回落到通用时间线并写入额外场景。
      const sceneTemplate = domainRequest ? undefined : detectSceneTemplate(intentMessage)
      const readDomain = domainRequest?.action === 'read'

      // 0. 就地微调快捷项（选中工具条的三个快捷项）：离线演示下各有确定的效果，或如实说明做不到
      const quickAction = matchInlineQuickAction(message)
      if (quickAction !== undefined) {
        const { document, selectedIds } = deps.getSnapshot()
        const targets = selectedIds
          .map((id) => document.elements[id])
          .filter(
            (item): item is CanvasElement =>
              item !== undefined &&
              item.type !== 'connector' &&
              item.type !== 'scene' &&
              item.sceneId === undefined,
          )
        if (targets.length === 0) {
          yield { kind: 'say', text: '请先选中要微调的元素。' }
          return
        }
        const targetIds = targets.map((item) => item.id)

        if (quickAction.id === 'extend-related') {
          yield {
            kind: 'say',
            text: `「${quickAction.label}」要先理解所选元素的内容才能想出相关的节点，离线演示做不到，画布没有改动。${MOCK_SWITCH_HINT}。`,
          }
          return
        }

        const updates =
          quickAction.id === 'condense-text' ? condenseUpdates(targets) : unifyUpdates(targets)
        if (updates.length === 0) {
          yield {
            kind: 'say',
            text:
              quickAction.id === 'condense-text'
                ? `离线演示的「精简文案」只会截短文字（保留第一句、不超过 ${CONDENSE_MAX_LENGTH} 字）；${namesOf(targetIds)} 没有可以再删减的文字，画布没有改动。要改写措辞或进一步压缩表达，${MOCK_SWITCH_HINT}。`
                : `离线演示的「统一排版风格」只会套用固定规则：图形统一为第一个所选图形的尺寸与「${UNIFY_COLOR_PRESET.label}」配色，文本统一为 ${UNIFY_FONT_SIZE} 号字；${namesOf(targetIds)} 已经符合这套规则，画布没有改动。要调整间距与配色层次，${MOCK_SWITCH_HINT}。`,
          }
          return
        }

        const result = await ctx.callTool(nextCall('update_elements', { updates }))
        yield {
          kind: 'say',
          text: !result.ok
            ? `修改未成功：${result.message}`
            : quickAction.id === 'condense-text'
              ? `已精简 ${updates.length} 个元素的文字：${namesOf(updates.map((item) => item.elementId))}。离线演示只做了截短（保留第一句、不超过 ${CONDENSE_MAX_LENGTH} 字），没有改写措辞；需要真正的文案润色，${MOCK_SWITCH_HINT}。`
              : `已统一 ${updates.length} 个元素的排版风格：${namesOf(updates.map((item) => item.elementId))}。离线演示只套用了固定规则（图形统一为第一个所选图形的尺寸与「${UNIFY_COLOR_PRESET.label}」配色，文本统一为 ${UNIFY_FONT_SIZE} 号字），没有调整间距与层次；需要更细的排版设计，${MOCK_SWITCH_HINT}。`,
        }
        return
      }

      // 1. 版本总结、多人归因与汇报文案（避免拦截「历史时间线」创作请求）
      const asksHistorySummary =
        /总结|汇报|谁改|归因|变更|改动|进版|(?:版本|修改|编辑)历史/.test(intentMessage) &&
        sceneTemplate === undefined
      if (asksHistorySummary) {
        const result = await ctx.callTool(
          nextCall('summarize_canvas_history', { focus: summarizeHistoryFocus(intentMessage) }),
        )
        if (!result.ok) {
          yield { kind: 'say', text: `历史总结调用未成功：${result.message}` }
          return
        }
        const refText = namesOf(result.affectedIds)
        yield {
          kind: 'say',
          text:
            refText === ''
              ? (result.summary ?? '已完成画布历史总结。')
              : `${result.summary ?? '已完成画布历史总结。'}\n\n涉及存活元素：${refText}`,
        }
        return
      }

      // 2. 结构体检与可选一键修复（兼容单源规则引擎五类建议提示词，不劫持普通连线/排布选区指令）
      const isRuleSuggestion = RULE_ENGINE_SUGGESTION_RE.test(intentMessage)
      if (
        !readDomain &&
        (isRuleSuggestion ||
          /体检|诊断|健康|孤立|重叠|遮挡|层级混乱|流向混乱|双向.*环路|重复文案|重复文本|重复节点|空白图形/.test(
            intentMessage,
          ))
      ) {
        const inspectResult = await ctx.callTool(nextCall('inspect_canvas', {}))
        if (!inspectResult.ok) {
          yield { kind: 'say', text: `画布体检失败：${inspectResult.message}` }
          return
        }

        const wantsAutoFix =
          isRuleSuggestion ||
          /修复|解决|补充连线|补线|拉开间距|重新规划|重新梳理|重新计算|补充清晰|补充明确|具体区分名称|清理重复|补齐/.test(
            intentMessage,
          )
        if (!wantsAutoFix) {
          const report = inspectResult.output as InspectCanvasOutput | undefined
          const refText = namesOf(inspectResult.affectedIds)
          // 体检结果原文按「[类别] …（建议工具：…；元素：ID）」逐条列出，回复里改用体检摘要与逐条的问题明细
          const findingLines = (report?.findings ?? []).map((finding) => `- ${finding.detail}`)
          yield {
            kind: 'say',
            text:
              refText === '' || report === undefined || findingLines.length === 0
                ? (report?.summary ?? '画布结构状态良好。')
                : `${report.summary}\n${findingLines.join('\n')}\n\n可在执行记录中点击定位问题元素：${refText}`,
          }
          return
        }

        const fromCapsule = intentMessage === CAPSULE_REPAIR_PROMPT
        const overlapOnly = intentMessage === CAPSULE_OVERLAP_PROMPT
        if (!mentionedIds.length && (fromCapsule || overlapOnly || original !== instruction)) {
          yield { kind: 'say', text: '未找到提及的元素，请重新选择要修复的节点。' }
          return
        }
        const report = inspectResult.output as InspectCanvasOutput | undefined
        // 单项修复不能顺带补线或移动未选中的其他流程。
        const scoped = new Set(mentionedIds)
        const crossing = report?.findings.find(
          (f) => f.crossings?.length && intentMessage === f.suggestion,
        )
        const findings = (report?.findings ?? []).filter((finding) => {
          if (
            scoped.size &&
            !(finding.repairElementIds ?? finding.elementIds).some((id) => scoped.has(id))
          )
            return false
          if (overlapOnly) return finding.kind === 'overlapping-elements'
          return !crossing || finding === crossing
        })
        const findingKinds = new Set(findings.map((finding) => finding.kind))
        const fixNotes: string[] = []
        const fixedIds: string[] = []

        if (findingKinds.has('isolated-node')) {
          // 全图扫描会按 x 排序给每一对相邻自由图形补线;若直接全用,会把两个本来
          // 各自连通的集群在交界处桥接起来。这里只保留至少一端是规则引擎判定为
          // 孤立的图形,确保「孤立节点联通」不会改动既有拓扑。
          const isolatedIds = new Set(
            findings
              .filter((finding) => finding.kind === 'isolated-node')
              .flatMap((finding) => finding.elementIds)
              .filter((id) => !scoped.size || scoped.has(id)),
          )
          const { pairs } = computeMissingConnections(deps.getSnapshot(), false)
          const isolatedPairs = pairs.filter(
            (pair) =>
              (!scoped.size || (scoped.has(pair.fromId) && scoped.has(pair.toId))) &&
              (isolatedIds.has(pair.fromId) || isolatedIds.has(pair.toId)),
          )
          const connections = fromCapsule
            ? (attachIsolatedNodes(deps.getSnapshot(), isolatedIds) ?? isolatedPairs)
            : isolatedPairs
          if (connections.length > 0) {
            const connectRes = await ctx.callTool(nextCall('connect_elements', { connections }))
            if (connectRes.ok) {
              fixNotes.push(`已补充 ${connections.length} 条流程连线`)
              fixedIds.push(...connectRes.affectedIds)
            }
          }
        }

        let layoutNotes = ''
        const hierarchy = findings.find((finding) => finding.kind === 'hierarchy-disorder')
        let needsSpacing = findingKinds.has('overlapping-elements')
        if (hierarchy) {
          const { plans, pending, wholeFlowCycle } = planHierarchyRepairs(
            deps.getSnapshot(),
            hierarchy,
            scoped,
            fromCapsule,
          )
          // 网格会覆盖刚修好的流程。仅全图联通成环且还要处理孤立或重叠时沿用普通间距整理。
          needsSpacing = wholeFlowCycle && (needsSpacing || findingKinds.has('isolated-node'))
          for (const plan of plans) {
            const arrangeRes = await ctx.callTool(nextCall('arrange_elements', plan))
            if (!arrangeRes.ok) {
              pending.add('部分布局无法自动整理，请核对连线方向与可用空间。')
            } else if (arrangeRes.affectedIds.length > 0) {
              fixNotes.push(`已按 ${plan.layout} 重新排布 ${arrangeRes.affectedIds.length} 个元素`)
              fixedIds.push(...arrangeRes.affectedIds)
            }
          }
          layoutNotes = [...pending].join('')
        }

        if (needsSpacing) {
          // 未涉及布局告警的旁注保留原位，也不占用批量排版的名额。
          const involved = new Set(
            findings
              .filter((f) => f.kind === 'overlapping-elements' || f.kind === 'hierarchy-disorder')
              .flatMap((f) => f.repairElementIds ?? f.elementIds),
          )
          const targets = layoutCards(visibleFreeNodes(deps.getSnapshot())).filter(
            (item) => involved.has(item.id) && (!scoped.size || scoped.has(item.id)),
          )
          const cards = fromCapsule
            ? includeOverlappingCycles(deps.getSnapshot(), targets)
            : targets
          if (cards.length > MAX_ARRANGE_NODES) {
            layoutNotes += '待整理节点超过排版上限（' + MAX_ARRANGE_NODES + ' 个），请分段整理。'
          } else if (cards.length >= 2) {
            const layout = cards.length >= 5 ? 'grid' : pickArrangeLayout(intentMessage, cards)
            const ids = new Set(cards.map((n) => n.id))
            const hasBranches =
              layout === 'grid' &&
              Object.values(deps.getSnapshot().document.elements).some(
                (n) => n.type === 'connector' && n.text && ids.has(n.fromId) && ids.has(n.toId),
              )
            const arrangeRes = await ctx.callTool(
              nextCall('arrange_elements', {
                elementIds: [...ids],
                layout,
                // 带条件的分支要能放下四个汉字的标签，并在两侧留出净空。
                gap: hasBranches ? 72 : 36,
              }),
            )
            if (!arrangeRes.ok) {
              layoutNotes += arrangeRes.message
            } else if (arrangeRes.affectedIds.length > 0) {
              fixNotes.push(`已按 ${layout} 重新排布 ${arrangeRes.affectedIds.length} 个元素`)
              fixedIds.push(...arrangeRes.affectedIds)
            }
          }
        }

        if (findingKinds.has('unnamed-shape')) {
          const emptyShapes = visibleFreeNodes(deps.getSnapshot()).filter(
            (item): item is ShapeElement =>
              item.type === 'shape' &&
              item.text.trim() === '' &&
              (!scoped.size || scoped.has(item.id)),
          )
          if (emptyShapes.length > 0) {
            const updateRes = await ctx.callTool(
              nextCall('update_elements', {
                updates: emptyShapes.map((shape, idx) => ({
                  elementId: shape.id,
                  text: `功能节点 ${idx + 1}`,
                })),
              }),
            )
            if (updateRes.ok) {
              fixNotes.push(`已为 ${emptyShapes.length} 个空白图形补充名称`)
              fixedIds.push(...updateRes.affectedIds)
            }
          }
        }

        if (findingKinds.has('duplicate-content')) {
          const freeItems = visibleFreeNodes(deps.getSnapshot())
          const occupiedByType = new Map<string, Set<string>>()
          const textBuckets = new Map<string, CanvasElement[]>()
          for (const item of freeItems) {
            if (item.type !== 'shape' && item.type !== 'text') continue
            const normalized = item.text.trim()
            if (normalized === '') continue
            let occupied = occupiedByType.get(item.type)
            if (occupied === undefined) {
              occupied = new Set<string>()
              occupiedByType.set(item.type, occupied)
            }
            occupied.add(normalized)
            const bucketKey = `${item.type}:${normalized}`
            const bucket = textBuckets.get(bucketKey)
            if (bucket === undefined) textBuckets.set(bucketKey, [item])
            else bucket.push(item)
          }
          const renameUpdates: Array<{ readonly elementId: string; readonly text: string }> = []
          for (const group of textBuckets.values()) {
            const first = group[0]
            if (group.length < 2 || first === undefined) continue
            if (first.type !== 'shape' && first.type !== 'text') continue
            const baseText = first.text.trim()
            const occupied = occupiedByType.get(first.type) ?? new Set<string>()
            let branchIndex = 2
            for (let idx = 1; idx < group.length; idx += 1) {
              const target = group[idx]
              if (target === undefined || (scoped.size && !scoped.has(target.id))) continue
              let nextText = `${baseText}（分支 ${branchIndex}）`
              while (occupied.has(nextText)) {
                branchIndex += 1
                nextText = `${baseText}（分支 ${branchIndex}）`
              }
              occupied.add(nextText)
              branchIndex += 1
              renameUpdates.push({
                elementId: target.id,
                text: nextText,
              })
            }
          }
          if (renameUpdates.length > 0) {
            const dupRes = await ctx.callTool(
              nextCall('update_elements', { updates: renameUpdates }),
            )
            if (dupRes.ok) {
              fixNotes.push(`已为 ${renameUpdates.length} 个重复文案节点补充区分名称`)
              fixedIds.push(...dupRes.affectedIds)
            }
          }
        }

        if (fixNotes.length === 0) {
          yield {
            kind: 'say',
            text: (report?.summary ?? '画布暂无需自动修复的结构异常。') + layoutNotes,
          }
          return
        }

        const verifyResult = await ctx.callTool(nextCall('inspect_canvas', {}))
        const after = verifyResult.ok
          ? (verifyResult.output as InspectCanvasOutput | undefined)
          : undefined
        let verification = ''
        if (after?.layoutWarnings?.length) verification = after.summary
        else if (after?.score !== undefined) verification = `复检健康评分：${after.score} 分。`
        verification += layoutNotes
        const uniqueIds = [...new Set(fixedIds)]
        yield {
          kind: 'say',
          text: `已完成体检并执行自动修复（${fixNotes.join('；')}）。${verification}\n\n受影响元素：${namesOf(uniqueIds)}`,
        }
        return
      }

      // 兼容旧的按选区删除，也只读剥离提及后的指令，不能再次把标题里的冒号当作分隔符。
      const subject = contextDeletionSubject(intentMessage)
      const isExplicitDeleteIntent = subject !== undefined

      const hasExplicitToolIntent =
        sceneTemplate !== undefined ||
        isExplicitDeleteIntent ||
        /(?:画|生成|创建|绘制|制作|新建).*?(?:示例|流程|架构|链路|拓扑|示意图|步骤图)/.test(
          intentMessage,
        ) ||
        /连接|连线|串联|整理|排布|排列|对齐|网格|横向|纵向|搜索|查找|定位|找一下/.test(
          intentMessage,
        )

      const hasPoliteActionPrefix =
        /^(?:嗨.*麻烦|请|麻烦|能|可以|能否|能不能)?(?:帮我)?(?:针对元素[^：:]+[：:])?\s*(?:画|生成|创建|绘制|制作|新建|把|将|连接|连线|串联|整理|排布|排列|批量)?(?:删除|移除|清除|清空|用\s*(?:arrange_elements|connect_elements))?/.test(
          message,
        ) &&
        /^(?:嗨.*麻烦|请|麻烦|能|可以|能否|能不能)?(?:帮我)?(?:针对元素[^：:]+[：:])?\s*(?:画|生成|创建|绘制|制作|新建|把|将|连接|连线|串联|整理|排布|排列|批量删除|删除|移除|清除|清空|用\s*(?:arrange_elements|connect_elements))/.test(
          message,
        )

      const isExplicitReadOnlyInquiry =
        !/搜索|查找|定位|找一下/.test(intentMessage) &&
        !isExplicitDeleteIntent &&
        (/解释|介绍|说明一下|讲一下|为什么|为何|画布有什么|有哪些元素|几个元素|什么元素/.test(
          intentMessage,
        ) ||
          (!hasPoliteActionPrefix &&
            /(?:怎么|如何|是否|有没有|吗[？?]?$|[？?]$)/.test(intentMessage)))

      // 3. 画布现状与选区/@ 提及问答（显式只读提问优先，避免误触发写工具改写画布）
      if (
        readDomain ||
        isExplicitReadOnlyInquiry ||
        (!hasExplicitToolIntent && /当前画布|选中.*(内容|元素)|针对元素/.test(message))
      ) {
        const snapshot = deps.getSnapshot()
        const elements = snapshot.document.elements
        // 离线演示只能列出元素名称：用户要的是「解释」时如实说明做不到
        const explanationNote = /解释|介绍|说明一下|讲一下|为什么|为何/.test(message)
          ? `\n\n离线演示只能列出元素名称，无法解释或改写内容；${MOCK_SWITCH_HINT}。`
          : ''
        const mentioned = mentionedIds
          .map((id) => elements[id])
          .filter((item): item is CanvasElement => item !== undefined)
        if (mentioned.length > 0) {
          const lines = describeElements(
            snapshot.document,
            mentioned.map((item) => item.id),
          )
          yield {
            kind: 'say',
            text: `针对提及的 ${mentioned.length} 个画布元素：\n${lines.map((line) => `- ${line}`).join('\n')}${explanationNote}`,
          }
          return
        }
        const selected = snapshot.selectedIds
          .map((id) => elements[id])
          .filter((item): item is CanvasElement => item !== undefined)
        if (selected.length > 0) {
          const lines = describeElements(
            snapshot.document,
            selected.map((item) => item.id),
          )
          yield {
            kind: 'say',
            text: `当前选中了 ${selected.length} 个画布元素：\n${lines.map((line) => `- ${line}`).join('\n')}${explanationNote}`,
          }
          return
        }
        const all = Object.values(elements)
        if (all.length === 0) {
          yield {
            kind: 'say',
            text: '当前画布为空，你可以直接发送“生成示例流程图”或“生成项目推进时间线”开始创作。',
          }
          return
        }
        const visible = all.filter((item) => item.type !== 'connector' && item.type !== 'scene')
        const connectors = all.filter((item) => item.type === 'connector')
        const preview = elementNames(
          snapshot.document,
          visible.slice(0, 6).map((item) => item.id),
        )
        yield {
          kind: 'say',
          text: `当前画布共有 ${visible.length} 个可见元素与 ${connectors.length} 条连线，包含：${preview}。`,
        }
        return
      }

      // 3.5 兼容「删除左边的节点」等依赖提及或选区的表述，禁止扩大到整图。
      if (isExplicitDeleteIntent) {
        const text = await deleteReply({ target: 'elements', scope: 'context', subject })
        yield { kind: 'say', text }
        return
      }

      // 4. 节点连线意图（优先作用于 @ 提及目标，其次当前选区）
      if (/连接|连线|串联/.test(intentMessage)) {
        const { pairs } = computeMissingConnections(deps.getSnapshot(), true, mentionedIds)
        if (pairs.length === 0) {
          yield {
            kind: 'say',
            text: '当前没有可补充的新增节点连线（请至少准备 2 个未相连的图形/文本节点）。',
          }
          return
        }
        const result = await ctx.callTool(nextCall('connect_elements', { connections: pairs }))
        // 连线没有自己的名称：用「起点 → 终点」说明，两端取元素名称
        const document = deps.getSnapshot().document
        const endpointNames = nameMapOf(
          document,
          pairs.flatMap((pair) => [pair.fromId, pair.toId]),
        )
        const endpointOf = (id: string): string => endpointNames.get(id) ?? '已删除的元素'
        const connectionNames = pairs
          .slice(0, 6)
          .map((pair) => `${endpointOf(pair.fromId)} → ${endpointOf(pair.toId)}`)
        const connectionText =
          pairs.length > 6
            ? `${connectionNames.join('、')} 等 ${pairs.length} 条连线`
            : connectionNames.join('、')
        yield {
          kind: 'say',
          text: result.ok
            ? `${result.summary ?? `已创建 ${pairs.length} 条连线`}。新增连线：${connectionText}`
            : `连线未创建成功：${result.message}`,
        }
        return
      }

      // 5. 版面整理意图（优先作用于 @ 提及目标，其次当前选区）
      if (/整理|排布|排列|对齐|网格|横向|纵向/.test(intentMessage)) {
        const snapshot = deps.getSnapshot()
        const focusIds = mentionedIds.length > 0 ? mentionedIds : snapshot.selectedIds
        const selected = focusIds
          .map((id) => snapshot.document.elements[id])
          .filter(
            (item): item is CanvasElement =>
              item !== undefined &&
              item.type !== 'connector' &&
              item.type !== 'scene' &&
              item.sceneId === undefined,
          )
        const targets = (selected.length >= 2 ? selected : visibleFreeNodes(snapshot)).slice(
          0,
          MAX_ARRANGE_NODES,
        )
        if (targets.length < 2) {
          yield {
            kind: 'say',
            text: '当前画布至少需要 2 个可排布的自由元素才能执行版面整理。',
          }
          return
        }
        const layout = pickArrangeLayout(intentMessage, targets)
        const result = await ctx.callTool(
          nextCall('arrange_elements', {
            elementIds: targets.map((item) => item.id),
            layout,
            gap: 32,
          }),
        )
        yield {
          kind: 'say',
          text: result.ok
            ? result.affectedIds.length > 0
              ? `${result.summary ?? '已完成元素整理'}。调整元素：${namesOf(result.affectedIds)}`
              : (result.summary ?? '元素位置没有变化。')
            : `版面整理未成功：${result.message}`,
        }
        return
      }

      // 6. 元素搜索定位意图
      if (/搜索|查找|定位|找一下/.test(message)) {
        yield { kind: 'say', text: await searchReply(extractSearchQuery(message)) }
        return
      }

      // 7. 结构化场景生成意图（create_scene）
      if (sceneTemplate !== undefined) {
        const sceneResult: ToolExecutionResult = await ctx.callTool(
          nextCall('create_scene', buildSceneInput(sceneTemplate, message)),
        )
        if (sceneResult.ok) {
          yield {
            kind: 'say',
            text: `${sceneResult.summary ?? '已创建结构化场景'}。包含元素：${namesOf(sceneResult.affectedIds)}`,
          }
          return
        }

        // 当现有非空画布占用了场景中心区时，改用防重叠小批量节点补充并如实说明
        const baseY = computeNextVerticalBaseY(deps.getSnapshot())
        const topic = extractTopicLabel(message, '新增主题模块')
        const fallbackResult = await ctx.callTool(
          nextCall(
            'create_elements',
            buildFlowElementsPayload(
              `${topic}（补充模块）`,
              [`${topic} · 要点一`, `${topic} · 要点二`, `${topic} · 要点三`],
              baseY,
              false,
            ),
          ),
        )
        yield {
          kind: 'say',
          text: fallbackResult.ok
            ? `画布中央区域已被既有元素占用，放不下完整场景；已在下方（y=${baseY}）补充一个三步模块：${namesOf(fallbackResult.affectedIds)}`
            : `场景创建未成功：${fallbackResult.message}`,
        }
        return
      }

      // 8. 流程类请求：离线演示的示例能力，标题取自输入主题；空白画布首轮仍是 6 元素流程，
      //    非空画布按既有内容下方追加（追加落点见 computeNextVerticalBaseY）
      const asksFlow = !domainRequest && (FLOW_REQUEST_RE.test(message) || /示例/.test(message))
      const snapshot = deps.getSnapshot()
      if (!asksFlow) {
        // 未命中任何规则：不再写入与输入无关的固定流程，如实说明离线演示的范围与切换入口
        yield {
          kind: 'say',
          text: `离线演示不支持这条指令，画布没有改动。当前是 Mock 模式，不连接大模型，只支持${MOCK_DEMO_SCOPE}；想按自己的描述生成或修改内容，${MOCK_SWITCH_HINT}。`,
        }
        return
      }

      const topic = extractFlowTopic(message)
      const wantsBuiltinExample = BUILTIN_EXAMPLE_RE.test(topic)
      const isBlank = Object.keys(snapshot.document.elements).length === 0
      const baseY = computeNextVerticalBaseY(snapshot)
      const title = wantsBuiltinExample
        ? isBlank
          ? DEMO_FLOW_TITLE
          : '示例流程'
        : topic || '示例流程'
      const steps = wantsBuiltinExample && isBlank ? DEMO_FLOW_STEPS : PLACEHOLDER_FLOW_STEPS
      const result = await ctx.callTool(
        nextCall('create_elements', buildFlowElementsPayload(title, steps, baseY, isBlank)),
      )
      if (!result.ok) {
        yield { kind: 'say', text: `创建未成功：${result.message}` }
        return
      }

      // 新建的元素要等工具返回后才在快照里：取最新快照来命名三个步骤
      const stepNames = describeElements(deps.getSnapshot().document, result.affectedIds)
        .filter((name) => name.startsWith('矩形'))
        .join(' → ')
      const placeholderNote = `离线演示不会理解指令里的具体内容，这三个步骤只是占位；需要真正的流程拆解，${MOCK_SWITCH_HINT}。`
      let text: string
      if (isBlank && wantsBuiltinExample) {
        text = `已创建离线示例流程「${DEMO_FLOW_TITLE}」：${stepNames}。\n\n当前是离线演示，只支持${MOCK_DEMO_SCOPE}；想按自己的描述生成内容，${MOCK_SWITCH_HINT}。`
      } else if (isBlank) {
        text =
          (topic === '' ? '已生成一条三步示例流程' : `已按主题「${topic}」生成一条三步示例流程`) +
          `（${PLACEHOLDER_FLOW_STEPS.join(' → ')}）。${placeholderNote}`
      } else {
        text = `已在现有内容下方（y=${baseY}）追加示例流程「${title}」。${placeholderNote}`
      }
      yield { kind: 'say', text }
    }
    for await (const step of runPlan()) {
      if (blockedWriteInAskMode && step.kind === 'say') {
        yield {
          kind: 'say',
          text: '当前处于「Ask 只读」模式，已禁止修改画布。如需创建或编辑图形，请先在输入区切换为「Agent 编辑」模式。',
        }
        return
      }
      yield step
    }
  }
}
