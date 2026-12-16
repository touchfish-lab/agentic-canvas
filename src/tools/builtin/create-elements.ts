import { groupsExistingCards, reserveRows } from '../../canvas/layout/spatial'
import { duplicatePartitionTitle } from '../../canvas/layout/partitionGrid'
import { domainLinks, isDomain, emphasis } from '../../canvas/layout/domain'
import { fitCard, normalizeLabel } from '../../canvas/layout/measure'
/**
 * 内置工具 create_elements(任务 2.1~2.3,m1 spec「内置工具 create_elements」)。
 *
 * 批量创建文本/图形/连线元素:结构校验由 registry 完成(design M1-C ①),
 * 本 handler 承担语义校验(②)、真实 ID 分配与 tempId 绑定(③)、
 * 构造单条归因事务(origin 'agent',④)与写 store(⑤);dry-run 共享校验与预分配,
 * 但不 bind、不 apply,产出 PlannedChanges(计划中的预分配 ID 仅用于展示,
 * 后续真实执行会重新分配,两者不保证一致)。
 *
 * 元素负载对齐 A 线 CanvasElement(id/type/position/size/text/style/shapeKind/fromId/toId),
 * 其中 style 始终写入(缺省空对象),shape 始终写入 shapeKind(缺省 rectangle);
 * HLC 使用 shared/transaction 的标准实现。
 */

import type {
  DryRunResult,
  ToolCall,
  ToolDefinition,
  ToolExecutionFailure,
  ToolExecutionResult,
} from '../protocol'
import { isTempId } from '../temp-id'
import type { BuiltinToolHandler, ToolExecutionContext } from '../registry'
import type { AttributedTransaction, CanvasOperation } from '../transaction'
import type { SchemaIssue } from '../validate'
import { requireFiniteNumber, requireNonBlankText, requirePositiveNumber } from '../validate'
import { createHlc } from '../../shared/transaction'
import { createId } from '../../shared/id'
import type { AnchorPosition, ShapeKind } from '../../shared/element'
import {
  applyCreateElementsLayout,
  resolveOverlaps,
  CREATE_ELEMENTS_LAYOUT_MODES,
  type CreateElementsLayoutMode,
  type MutableLayoutDraft,
} from './create-elements-layout'

/** 图形种类,A 线数据模型与渲染层的合法取值。 */
const SHAPE_KINDS: readonly ShapeKind[] = [
  'rectangle',
  'circle',
  'diamond',
  'triangle',
  'hexagon',
  'star',
]

/** shape 未显式指定 shapeKind 时的默认值:保证工具输出始终满足 A 线结构不变量。 */
const DEFAULT_SHAPE_KIND: ShapeKind = 'rectangle'

const ANCHOR_POSITIONS: readonly AnchorPosition[] = [
  'top',
  'right',
  'bottom',
  'left',
  'center',
  'auto',
]

// 流程角色仅用于生成默认外观，不增加画布存储字段。
const FLOW_STYLES = {
  start: { fill: '#183B56', stroke: '#183B56', color: '#FFFFFF', borderRadius: 32 },
  process: { fill: '#F1F6FD', stroke: '#7798BD', color: '#173858', borderRadius: 10 },
  decision: { fill: '#FFF4D9', stroke: '#CA8A24', color: '#71430C' },
  end: { fill: '#DDF6EB', stroke: '#369878', color: '#115642', borderRadius: 32 },
}

/** create_elements 工具定义:入参 schema 即结构校验依据(registry 消费)。 */
export const createElementsTool: ToolDefinition = {
  name: 'create_elements',
  description:
    '自由批量创建画布元素(文本、图形、连线)，支持任意混合形状、自定义配色、跨分支关联与连线标签。' +
    '每个元素以 tempId(必须 tmp- 前缀、批内唯一)作为调用内临时引用；连线用 fromTempId/toTempId 引用同批非连线元素，并支持可选 text 边标签与 style.pathStyle="bezier" 平滑曲线。' +
    '推荐在绘制多节点流程图/架构图/自由导图/关系图时传 layout("layered-lr" | "layered-tb" | "radial" | "grid")，' +
    '此时可省略 position/size，由本地引擎自动按文本测算尺寸、留足边标签间距并防重叠排布（画布随内容无限自动扩张，无需挤在 1200×800 内）；' +
    '手写坐标时也可传 autoSize:true / avoidOverlap:true 自动撑开文字与推开重叠。' +
    '全部元素构成一条归因事务原子写入。创建前先看 elementIndex；已有元素请用 update_elements。',
  inputSchema: {
    type: 'object',
    properties: {
      layout: {
        type: 'string',
        enum: [...CREATE_ELEMENTS_LAYOUT_MODES],
        description:
          '可选声明式自动布局：none(手写坐标，默认) / layered-lr(左到右分层流程与架构) / layered-tb(上到下分层架构) / radial(中心放射自由导图) / grid(卡片网格) / bracket(按轮次列出 8+4+2+1 个 shape) / roadmap(按时间给 shape，text 为对应批注) / swimlane(text 为阶段列头，shape 每行先给行头再给各列卡片)；非 none 时可省略元素 position/size',
      },
      highlightPath: {
        type: 'array',
        items: { type: 'string' },
        description: '按顺序传入本批文本或图形的 tempId，自动同步加粗路径上的相连边，不要传连线 ID',
      },
      autoSize: {
        type: 'boolean',
        description: '可选：按文本自动测算最小可读尺寸，避免溢出或缩字（启用 layout 时默认开启）',
      },
      avoidOverlap: {
        type: 'boolean',
        description: '可选：写入前自动推开批内与存量元素重叠（启用 layout 时默认开启）',
      },
      elements: {
        type: 'array',
        description: '待创建元素清单,不能为空',
        items: {
          type: 'object',
          properties: {
            kind: {
              type: 'string',
              enum: ['text', 'shape', 'connector'],
              description: '元素种类:文本 / 图形 / 连线',
            },
            flowRole: {
              type: 'string',
              enum: Object.keys(FLOW_STYLES),
              description:
                '流程图 shape 的语义角色，自动提供形状与样式。显式 shapeKind 和 style 优先。',
            },
            shapeKind: {
              type: 'string',
              enum: ['rectangle', 'circle', 'diamond', 'triangle', 'hexagon', 'star'],
              description: '图形种类,仅 shape 使用;缺省 rectangle。text/connector 不要传该字段',
            },
            tempId: {
              type: 'string',
              description: "调用内临时引用,必须以 'tmp-' 开头且批内唯一",
            },
            position: {
              type: 'object',
              description: '画布坐标(layout=none 时 text/shape 必填；启用自动 layout 时可省略)',
              properties: {
                x: { type: 'number', description: '横坐标' },
                y: { type: 'number', description: '纵坐标' },
              },
              required: ['x', 'y'],
              additionalProperties: false,
            },
            size: {
              type: 'object',
              description:
                '元素尺寸,宽高必须大于 0(layout=none 时 text/shape 必填；启用自动 layout 或 autoSize 时可省略)',
              properties: {
                width: { type: 'number', description: '宽度(> 0)' },
                height: { type: 'number', description: '高度(> 0)' },
              },
              required: ['width', 'height'],
              additionalProperties: false,
            },
            text: {
              type: 'string',
              description: '展示文本(text/shape 必填非空；connector 可选作连线标签)',
            },
            fromTempId: {
              type: 'string',
              description: '连线起点:引用同批元素的 tempId(仅 connector)',
            },
            toTempId: {
              type: 'string',
              description: '连线终点:引用同批元素的 tempId(仅 connector)',
            },
            fromAnchor: {
              type: 'string',
              enum: ['top', 'right', 'bottom', 'left', 'center', 'auto'],
              description: '可选连线起点锚点(仅 connector)',
            },
            toAnchor: {
              type: 'string',
              enum: ['top', 'right', 'bottom', 'left', 'center', 'auto'],
              description: '可选连线终点锚点(仅 connector)',
            },
            style: {
              type: 'object',
              description:
                '可选样式键值(如 fill/stroke/color/fontSize/fontWeight/borderRadius/pathStyle:"bezier"/arrowEnd 等；缺省为空对象)',
            },
          },
          required: ['kind', 'tempId'],
          additionalProperties: false,
        },
      },
    },
    required: ['elements'],
    additionalProperties: false,
  },
}

/** 语义校验失败 → invalid_params 失败结果(附 JSON Pointer,面向模型自纠)。 */
function invalidParams(call: ToolCall, issue: SchemaIssue): ToolExecutionFailure {
  return {
    ok: false,
    toolName: createElementsTool.name,
    callId: call.callId,
    code: 'invalid_params',
    message: issue.message,
    path: issue.path,
  }
}

export const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * 语义校验 + 草稿提炼(结构校验已由 registry 完成,这里做 schema 子集表达不了的部分)。
 * 校验顺序确定,首个问题即返回(fail-fast):
 * ① elements 非空;② 逐元素:kind/tempId(tmp- 前缀 + 批内唯一)/坐标有限/尺寸为正/
 * text|shape 文本非空/connector 端点字段在;③ 连线端点引用:同批存在且指向非 connector。
 */
interface ParsedCreateElements {
  readonly drafts: MutableLayoutDraft[]
  readonly layout: CreateElementsLayoutMode
  readonly autoSize: boolean
  readonly avoidOverlap: boolean
}

function parseAndValidate(
  input: Readonly<Record<string, unknown>>,
  reserved?: Iterable<string>,
): { ok: true; data: ParsedCreateElements } | { ok: false; issue: SchemaIssue } {
  const rawLayout = input.layout
  let layout: CreateElementsLayoutMode = 'none'
  if (rawLayout !== undefined) {
    if (
      typeof rawLayout !== 'string' ||
      !(CREATE_ELEMENTS_LAYOUT_MODES as readonly string[]).includes(rawLayout)
    ) {
      return {
        ok: false,
        issue: {
          path: '/layout',
          message: `layout 必须是 ${CREATE_ELEMENTS_LAYOUT_MODES.join(' / ')} 之一`,
        },
      }
    }
    layout = rawLayout as CreateElementsLayoutMode
  }

  const autoSize = typeof input.autoSize === 'boolean' ? input.autoSize : layout !== 'none'
  const avoidOverlap =
    typeof input.avoidOverlap === 'boolean' ? input.avoidOverlap : layout !== 'none'

  const rawElements = input.elements
  if (!Array.isArray(rawElements) || rawElements.length === 0) {
    return {
      ok: false,
      issue: { path: '/elements', message: 'elements 必须是非空数组:请至少提供一个待创建的元素' },
    }
  }

  const drafts: MutableLayoutDraft[] = []
  const seenTempIds = new Set<string>()

  for (let index = 0; index < rawElements.length; index += 1) {
    const base = `/elements/${index}`
    const label = `第 ${index + 1} 个元素`
    const element = rawElements[index]
    if (!isPlainObject(element)) {
      return { ok: false, issue: { path: base, message: `${label} 必须是对象` } }
    }

    // kind:enum 已由结构校验保证,这里防御性复核
    const kind = element.kind
    if (kind !== 'text' && kind !== 'shape' && kind !== 'connector') {
      return {
        ok: false,
        issue: {
          path: `${base}/kind`,
          message: `${label} 的 kind 必须是 text/shape/connector 之一`,
        },
      }
    }

    const role = element.flowRole
    if (
      role !== undefined &&
      (kind !== 'shape' || typeof role !== 'string' || !Object.hasOwn(FLOW_STYLES, role))
    ) {
      return {
        ok: false,
        issue: {
          path: `${base}/flowRole`,
          message: 'flowRole 仅支持图形的 start、process、decision 或 end',
        },
      }
    }
    // shapeKind:仅 shape 使用;缺省 rectangle,非法值拒绝(不能靠渲染层兜底)
    let shapeKind: ShapeKind | undefined
    if (kind === 'shape') {
      const rawShapeKind = element.shapeKind
      if (rawShapeKind === undefined) {
        shapeKind = role === 'decision' ? 'diamond' : DEFAULT_SHAPE_KIND
      } else if (
        typeof rawShapeKind === 'string' &&
        (SHAPE_KINDS as readonly string[]).includes(rawShapeKind)
      ) {
        shapeKind = rawShapeKind as ShapeKind
      } else {
        return {
          ok: false,
          issue: {
            path: `${base}/shapeKind`,
            message: `${label} 的 shapeKind '${String(rawShapeKind)}' 非法:必须是 rectangle/circle/diamond/triangle/hexagon/star 之一`,
          },
        }
      }
    } else if (element.shapeKind !== undefined) {
      return {
        ok: false,
        issue: {
          path: `${base}/shapeKind`,
          message: `${label} 不是图形元素,不能提供 shapeKind`,
        },
      }
    }

    // tempId:tmp- 前缀 + 批内唯一
    const tempId = element.tempId
    if (typeof tempId !== 'string' || !isTempId(tempId)) {
      return {
        ok: false,
        issue: {
          path: `${base}/tempId`,
          message: `${label} 的 tempId '${String(tempId)}' 缺少 'tmp-' 前缀:请以 'tmp-' 开头命名调用内临时引用`,
        },
      }
    }
    if (seenTempIds.has(tempId)) {
      return {
        ok: false,
        issue: {
          path: `${base}/tempId`,
          message: `${label} 的 tempId '${tempId}' 与本批较早元素重复:每个元素的 tempId 必须批内唯一`,
        },
      }
    }
    seenTempIds.add(tempId)

    // 坐标与尺寸:layout=none 时 text/shape 必填;启用自动 layout 时可省略(由排版引擎填充)
    let position = { x: 0, y: 0 }
    let size = { width: 0, height: 0 }
    let hasExplicitPosition = false
    let hasExplicitSize = false
    if (kind === 'text' || kind === 'shape') {
      const rawPosition = element.position
      if (rawPosition === undefined) {
        if (layout === 'none') {
          return {
            ok: false,
            issue: { path: `${base}/position`, message: `${label} 缺少 position 对象` },
          }
        }
      } else {
        if (!isPlainObject(rawPosition)) {
          return {
            ok: false,
            issue: { path: `${base}/position`, message: `${label} 缺少 position 对象` },
          }
        }
        for (const axis of ['x', 'y'] as const) {
          const issue = requireFiniteNumber(
            rawPosition[axis],
            `${base}/position/${axis}`,
            `${label} 的 position.${axis}`,
          )
          if (issue !== undefined) {
            return { ok: false, issue }
          }
        }
        position = { x: rawPosition.x as number, y: rawPosition.y as number }
        hasExplicitPosition = true
      }

      const rawSize = element.size
      if (rawSize === undefined) {
        if (layout === 'none' && !autoSize) {
          return {
            ok: false,
            issue: { path: `${base}/size`, message: `${label} 缺少 size 对象` },
          }
        }
      } else {
        if (!isPlainObject(rawSize)) {
          return { ok: false, issue: { path: `${base}/size`, message: `${label} 缺少 size 对象` } }
        }
        for (const dimension of ['width', 'height'] as const) {
          const issue = requirePositiveNumber(
            rawSize[dimension],
            `${base}/size/${dimension}`,
            `${label} 的 size.${dimension}`,
          )
          if (issue !== undefined) {
            return { ok: false, issue }
          }
        }
        size = { width: rawSize.width as number, height: rawSize.height as number }
        hasExplicitSize = true
      }
    }

    // 文本/图形:文本必填且非空白;连线:可选文本标签 + 必填端点字段
    const text = typeof element.text === 'string' ? normalizeLabel(element.text) : element.text
    if (kind === 'text' || kind === 'shape') {
      const issue = requireNonBlankText(text, `${base}/text`, `${label} 的 text`)
      if (issue !== undefined) {
        return { ok: false, issue }
      }
    }
    let fromTempId: string | undefined
    let toTempId: string | undefined
    let fromAnchor: AnchorPosition | undefined
    let toAnchor: AnchorPosition | undefined
    if (kind === 'connector') {
      for (const field of ['fromTempId', 'toTempId'] as const) {
        const ref = element[field]
        if (typeof ref !== 'string' || ref === '') {
          return {
            ok: false,
            issue: {
              path: `${base}/${field}`,
              message: `${label} 是连线元素,缺少 ${field}:请提供引用同批 tempId 的端点字段`,
            },
          }
        }
      }
      fromTempId = element.fromTempId as string
      toTempId = element.toTempId as string
      if (
        typeof element.fromAnchor === 'string' &&
        (ANCHOR_POSITIONS as readonly string[]).includes(element.fromAnchor)
      ) {
        fromAnchor = element.fromAnchor as AnchorPosition
      }
      if (
        typeof element.toAnchor === 'string' &&
        (ANCHOR_POSITIONS as readonly string[]).includes(element.toAnchor)
      ) {
        toAnchor = element.toAnchor as AnchorPosition
      }
    }

    // A 线结构不变量要求所有元素具备 object 形 style;模型未传时补空对象
    const style = isPlainObject(element.style)
      ? { ...(element.style as Record<string, unknown>) }
      : {}

    const defaults =
      role === undefined
        ? {}
        : {
            fontWeight: 600,
            fontSize: 15,
            ...FLOW_STYLES[role as keyof typeof FLOW_STYLES],
          }
    const effectiveStyle: Record<string, unknown> = { ...defaults, ...style }
    if (kind === 'shape' && hasExplicitSize && typeof text === 'string')
      size = fitCard(
        size,
        text,
        shapeKind === 'diamond',
        typeof effectiveStyle.fontSize === 'number' ? effectiveStyle.fontSize : 14,
      )
    drafts.push({
      kind,
      tempId,
      position: { x: position.x, y: position.y },
      size: { width: size.width, height: size.height },
      hasExplicitPosition,
      hasExplicitSize,
      style: effectiveStyle,
      ...(kind === 'text' || kind === 'shape'
        ? { text: text as string }
        : typeof text === 'string' && text.trim() !== ''
          ? { text: text.trim() }
          : {}),
      ...(kind === 'shape' ? { shapeKind } : {}),
      ...(kind === 'connector'
        ? {
            fromTempId,
            toTempId,
            ...(fromAnchor === undefined ? {} : { fromAnchor }),
            ...(toAnchor === undefined ? {} : { toAnchor }),
          }
        : {}),
    })
  }

  const isFlow = rawElements.some((item) => isPlainObject(item) && item.flowRole !== undefined)
  // 连线端点引用:同批存在且指向非连线元素(顺序无关,允许引用同批中更晚出现的元素)
  for (let index = 0; index < drafts.length; index += 1) {
    const draft = drafts[index]
    if (draft.kind !== 'connector') {
      continue
    }
    if (isFlow) {
      draft.style.arrowEnd ??= true
      draft.style.stroke ??= '#607D99'
    }
    for (const field of ['fromTempId', 'toTempId'] as const) {
      const ref = draft[field]
      if (ref === undefined) {
        continue
      }
      const target = drafts.find((candidate) => candidate.tempId === ref)
      if (target === undefined) {
        return {
          ok: false,
          issue: {
            path: `/elements/${index}/${field}`,
            message: `第 ${index + 1} 个元素的 ${field} '${ref}' 未在本批 elements 中定义:连线端点必须引用同批创建的 tempId(引用既有元素属于 connect_elements 工具的职责)`,
          },
        }
      }
      if (target.kind === 'connector') {
        return {
          ok: false,
          issue: {
            path: `/elements/${index}/${field}`,
            message: `第 ${index + 1} 个元素的 ${field} '${ref}' 指向了连线元素:连线端点必须指向文本或图形元素`,
          },
        }
      }
    }
  }

  if (isDomain(layout)) {
    const issue = domainLinks(layout, drafts, reserved)
    if (issue) return { ok: false, issue: { path: '/elements', message: issue } }
  }
  const path = input.highlightPath
  if (Array.isArray(path) && path.length) {
    const nodes = new Set(drafts.filter((d) => d.kind !== 'connector').map((d) => d.tempId))
    const index = path.findIndex((id) => !nodes.has(id))
    if (index !== -1)
      return {
        ok: false,
        issue: {
          path: '/highlightPath/' + index,
          message: '高亮路径只能引用本批文本或图形的 tempId，请更正第 ' + (index + 1) + ' 项',
        },
      }
    for (const d of drafts) {
      if (
        d.kind === 'connector'
          ? path.some((id, i) => id === d.fromTempId && path[i + 1] === d.toTempId)
          : path.includes(d.tempId)
      )
        Object.assign(d.style, emphasis)
    }
  }
  return { ok: true, data: { drafts, layout, autoSize, avoidOverlap } }
}

/** 只对已闭合的节点和两端均就绪的边做预排版，不分配 ID 或写入画布。 */
export function previewLayeredElements(
  items: readonly unknown[],
  layout: string | undefined,
): readonly unknown[] {
  if (layout !== 'layered-lr' && layout !== 'layered-tb') return items
  const records = items.filter(isPlainObject)
  const nodes = new Set(
    records.filter((item) => item.kind !== 'connector').map((item) => item.tempId),
  )
  const elements = records.filter(
    (item) => item.kind !== 'connector' || (nodes.has(item.fromTempId) && nodes.has(item.toTempId)),
  )
  const parsed = parseAndValidate({ layout, elements })
  if (!parsed.ok) return items
  const { drafts, autoSize, avoidOverlap } = parsed.data
  // 与 execute/dryRun 同口径：布局报告问题时提交会被拒绝，预览不展示这份几何，回退原始条目。
  const layoutIssue = applyCreateElementsLayout(drafts, {
    layout,
    autoSize,
    avoidOverlap,
    existingElements: {},
  })
  if (layoutIssue !== null) return items
  return drafts
}

/** 构造落库元素负载(id 由执行层分配;字段形状对齐 A 线 CanvasElement)。 */
function buildElementPayload(
  draft: MutableLayoutDraft,
  realId: string,
  endpoints?: { readonly fromId: string; readonly toId: string },
): Record<string, unknown> {
  const element: Record<string, unknown> = {
    id: realId,
    type: draft.kind,
    position: { ...draft.position },
    size: { ...draft.size },
    // style 必须始终存在(A 线结构不变量与渲染层均假定其为对象)
    style: { ...draft.style },
  }
  if (draft.text !== undefined) {
    element.text = draft.text
  }
  if (draft.kind === 'shape') {
    // shape 必须带合法 shapeKind,否则 A 线 store 会以结构不变量拒绝
    element.shapeKind = draft.shapeKind ?? DEFAULT_SHAPE_KIND
  }
  if (endpoints !== undefined) {
    element.fromId = endpoints.fromId
    element.toId = endpoints.toId
    if (draft.fromAnchor !== undefined) element.fromAnchor = draft.fromAnchor
    if (draft.toAnchor !== undefined) element.toAnchor = draft.toAnchor
  }
  return element
}

/**
 * 检查本 episode 内是否复用了已绑定的 tempId。
 * execute 与 dryRun 共用同一检查,保证「dry-run 与执行校验一致」。
 */
function findReusedTempId(
  drafts: readonly MutableLayoutDraft[],
  ctx: ToolExecutionContext,
): SchemaIssue | undefined {
  for (let index = 0; index < drafts.length; index += 1) {
    const draft = drafts[index]
    if (draft === undefined) continue
    if (ctx.tempIds.resolve(draft.tempId).kind === 'real') {
      return {
        path: `/elements/${index}/tempId`,
        message: `tempId '${draft.tempId}' 已在本次用户指令中使用过:每次工具调用必须使用新的 tempId`,
      }
    }
  }
  return undefined
}

/**
 * 为全部草稿分配真实 ID(不 bind):execute 与 dryRun 共用。
 * 语义校验已保证批内 tempId 唯一,分配结果一一对应。
 */
function allocateRealIds(
  drafts: readonly MutableLayoutDraft[],
  ctx: ToolExecutionContext,
): ReadonlyMap<string, string> {
  const realIdOf = new Map<string, string>()
  for (const draft of drafts) {
    realIdOf.set(draft.tempId, ctx.tempIds.allocateRealId())
  }
  return realIdOf
}

// 试算和提交共享同一份插入、推挤与布局计划。
function prepareBatch(
  { drafts, layout, autoSize, avoidOverlap }: ParsedCreateElements,
  call: ToolCall,
  ctx: ToolExecutionContext,
) {
  const existing = ctx.store.getDocument().elements
  // 手写坐标先测量再为旧行预留空间，最后才做显式请求的整批避让。
  const issue = applyCreateElementsLayout(drafts, {
    layout,
    autoSize,
    avoidOverlap: layout !== 'none' && avoidOverlap,
    existingElements: existing,
  })
  if (issue || layout !== 'none') return { issue, updates: [] }
  const nodes = Object.values(existing)
  const duplicate = duplicatePartitionTitle([
    ...nodes.filter((n) => !n.sceneId && (n.type === 'shape' || n.type === 'text')),
    ...drafts.flatMap((draft, draftIndex) =>
      draft.kind === 'connector'
        ? []
        : [{ ...draft, type: draft.kind, shapeKind: draft.shapeKind ?? 'rectangle', draftIndex }],
    ),
  ])
  if (duplicate !== undefined) {
    return {
      issue: {
        path: `/elements/${duplicate}/text`,
        message: '分区底框与顶部文字标题重复，请只保留一个标题并保留说明。',
      },
      updates: [],
    }
  }
  if (call.input.avoidOverlap === false) return { issue: null, updates: [] }
  const added = drafts.filter((d) => d.kind === 'shape' && d.hasExplicitPosition)
  const updates = reserveRows(nodes, added)
  if (avoidOverlap) {
    const positioned = { ...existing }
    for (const u of updates) positioned[u.id] = { ...existing[u.id]!, position: u.data.position }
    // 主动添加的分区覆盖旧卡片属于预期包含关系，不能把底框整体搬到画布下方。
    resolveOverlaps(
      drafts.filter((d) => d.kind !== 'shape' || !groupsExistingCards(d, nodes)),
      positioned,
    )
  }
  return { issue: null, updates }
}
/** create_elements 处理器:execute 写 store,dryRun 只产出计划(M1-C 流程)。 */
export const createElementsHandler: BuiltinToolHandler = {
  async execute(call: ToolCall, ctx: ToolExecutionContext): Promise<ToolExecutionResult> {
    const parsed = parseAndValidate(call.input, ctx.tempIds.bindings().keys())
    if (!parsed.ok) {
      return invalidParams(call, parsed.issue)
    }

    const { drafts } = parsed.data

    // 先拒绝本 episode 内已使用过的 tempId,再做任何分配/写入。
    const reusedTempId = findReusedTempId(drafts, ctx)
    if (reusedTempId !== undefined) {
      return invalidParams(call, reusedTempId)
    }

    // 自由建图护航：自动测算尺寸、声明式图布局与防重叠避让
    const { issue, updates } = prepareBatch(parsed.data, call, ctx)
    if (issue) return invalidParams(call, issue)

    // 语义校验通过后才分配真实 ID(不 bind):失败路径不产生任何绑定
    const realIdOf = allocateRealIds(drafts, ctx)
    // 操作排序:非连线元素在前、连线在后
    const orderedDrafts = [
      ...drafts.filter((draft) => draft.kind !== 'connector'),
      ...drafts.filter((draft) => draft.kind === 'connector'),
    ]
    const operations: CanvasOperation[] = updates.map((u) => ({
      kind: 'update',
      elementId: u.id,
      patch: u.data,
    }))
    for (const draft of orderedDrafts) {
      const realId = realIdOf.get(draft.tempId)
      if (realId === undefined) {
        throw new Error(`内部错误: tempId '${draft.tempId}' 未完成 ID 分配`)
      }
      if (draft.kind === 'connector') {
        const fromId = realIdOf.get(draft.fromTempId ?? '')
        const toId = realIdOf.get(draft.toTempId ?? '')
        if (fromId === undefined || toId === undefined) {
          throw new Error(`内部错误: connector '${draft.tempId}' 端点解析失败`)
        }
        operations.push({
          kind: 'create',
          element: buildElementPayload(draft, realId, { fromId, toId }),
        })
      } else {
        operations.push({ kind: 'create', element: buildElementPayload(draft, realId) })
      }
    }
    // affectedIds 按模型输入顺序返回全部新建真实 ID(含连线),供面板引用定位
    const affectedIds = drafts.map((draft) => realIdOf.get(draft.tempId) ?? '')

    affectedIds.push(...updates.map((u) => u.id))
    // 单条归因事务:整批元素一个撤销单元(spec),store 侧不变量为最终防线
    const transaction: AttributedTransaction = {
      id: createId('txn'),
      origin: 'agent',
      actorId: ctx.actorId,
      episode: ctx.episode,
      hlc: createHlc(),
      operations,
    }
    ctx.store.apply(transaction)

    // 写 store 成功后才提交 tempId 绑定:store 拒绝时映射表保持原样,同一 episode 可安全重试。
    for (const draft of drafts) {
      const realId = realIdOf.get(draft.tempId)
      if (realId === undefined) {
        throw new Error(`内部错误: tempId '${draft.tempId}' 未完成 ID 分配`)
      }
      ctx.tempIds.bind(draft.tempId, realId)
    }

    return {
      ok: true,
      toolName: createElementsTool.name,
      callId: call.callId,
      affectedIds,
      transaction,
      summary: `已创建 ${drafts.length} 个元素`,
    }
  },

  async dryRun(call: ToolCall, ctx: ToolExecutionContext): Promise<DryRunResult> {
    const parsed = parseAndValidate(call.input, ctx.tempIds.bindings().keys())
    if (!parsed.ok) {
      return { kind: 'error', error: invalidParams(call, parsed.issue) }
    }

    const { drafts } = parsed.data

    // 与 execute 共用 tempId 复用检查:dry-run 也不能给一个必然失败的调用出计划
    const reusedTempId = findReusedTempId(drafts, ctx)
    if (reusedTempId !== undefined) {
      return { kind: 'error', error: invalidParams(call, reusedTempId) }
    }

    const { issue, updates } = prepareBatch(parsed.data, call, ctx)
    if (issue) return { kind: 'error', error: invalidParams(call, issue) }

    // 同执行路径的 ID 预分配,但不 bind、不构造事务、不写 store(dry-run 不产生任何副作用)
    const realIdOf = allocateRealIds(drafts, ctx)
    const creates = drafts.map((draft) => {
      const realId = realIdOf.get(draft.tempId)
      if (realId === undefined) {
        throw new Error(`内部错误: tempId '${draft.tempId}' 未完成 ID 分配`)
      }
      let payload: Record<string, unknown>
      if (draft.kind === 'connector') {
        const fromId = realIdOf.get(draft.fromTempId ?? '')
        const toId = realIdOf.get(draft.toTempId ?? '')
        if (fromId === undefined || toId === undefined) {
          throw new Error(`内部错误: connector '${draft.tempId}' 端点解析失败`)
        }
        payload = buildElementPayload(draft, realId, { fromId, toId })
      } else {
        payload = buildElementPayload(draft, realId)
      }
      // PlannedElement.data = 除 id/type 外的负载投影(位置、尺寸、文本、样式、端点)
      const data: Record<string, unknown> = {}
      for (const [key, value] of Object.entries(payload)) {
        if (key !== 'id' && key !== 'type') {
          data[key] = value
        }
      }
      return { id: realId, type: draft.kind, data }
    })

    return {
      kind: 'plan',
      plan: {
        toolName: createElementsTool.name,
        callId: call.callId,
        creates,
        updates,
        deletes: [],
      },
    }
  },
}
