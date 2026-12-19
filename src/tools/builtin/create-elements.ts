import {
  containsChild,
  groupsExistingCards,
  overlaps,
  reserveRows,
} from '../../canvas/layout/spatial'
import { partitionTitleBox } from '../../canvas/layout/partitionGrid'
import { connectorOnPath } from '../../canvas/layout/connectorDirection'
import { domainEndArrow, domainLinks, isDomain, emphasis } from '../../canvas/layout/domain'
import { fitCard, normalizeLabel } from '../../canvas/layout/measure'
import { placeLocalNotes } from '../insights/localNotes'
import { arrowProperties, connectionSignature } from './connect-elements'
import {
  flowConnectorConflict,
  planInsertion,
  storedLinkPatch,
  type InsertionPlan,
} from './create-elements-insertion'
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
 * 其中 style 始终写入，连线补齐默认方向，shape 始终写入 shapeKind(缺省 rectangle)；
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
import type { AnchorPosition, CanvasElement, ShapeKind } from '../../shared/element'
import {
  applyCreateElementsLayout,
  resolveOverlaps,
  shiftForExistingTitles,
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

export const ANCHOR_POSITIONS: readonly AnchorPosition[] = [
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
    '每个元素以 tempId(必须 tmp- 前缀、同一用户指令内唯一)作为调用内临时引用；连线用 fromTempId/toTempId 引用同批非连线元素，并支持可选 text 边标签与 style.pathStyle="bezier" 平滑曲线。' +
    '连线须指向不同节点，同向同标签的连线只提交一次。' +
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
      columns: {
        type: 'integer',
        description:
          '仅 grid：指定每行 shape 的列数。表头也用 shape 并按行列出，标题和提示用独立 text，不占单元格。',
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
      insertMode: {
        type: 'string',
        enum: ['roadmap', 'swimlane', 'branch', 'before'],
        description:
          '在已有图上插入，省略 layout 和 position，size 可选。before 禁止指定 position，在流程图已有步骤之前插入一个 shape，anchorId 指向该步骤，自动改接全部正向入边并顺移后继。roadmap 提供一个 shape 和可选的一条 text 批注，自动拆分主线，插入周与后继起始周相同时按插入区间顺延后续周次，单周标记沿用后继周期。swimlane 按原单元格分别向下展开详情并顺延后续行。branch 为每个节点提供所属父节点 anchorId，系统在父节点附近寻找无碰撞位置，并自动连接父节点与新分支。',
      },
      elements: {
        type: 'array',
        minItems: 1,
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
                '流程图 shape 的语义角色，计算流和流水线请逐步设置，分层布局沿主轴展开。自动提供形状与样式，显式 shapeKind 和 style 优先。',
            },
            shapeKind: {
              type: 'string',
              enum: ['rectangle', 'circle', 'diamond', 'triangle', 'hexagon', 'star'],
              description: '图形种类,仅 shape 使用;缺省 rectangle。text/connector 不要传该字段',
            },
            tempId: {
              type: 'string',
              description:
                "调用内临时引用,必须以 'tmp-' 开头且同一用户指令内唯一，重试时不要复用已成功创建的 ID",
            },
            anchorId: {
              type: 'string',
              description:
                '真实 ID。局部编辑指定附注所对应的 @ 节点。before 指定要在其前面插入的原步骤。roadmap 在锚点右侧插入，锚点保持原位。如第 6 周结束时插单，选覆盖该周的 W5-6。swimlane 各行指定同一阶段列的原单元格，整列一次提交。branch 指定新增分支的所属父节点。',
            },
            position: {
              type: 'object',
              description:
                '画布坐标，启用自动 layout 或 insertMode 时可省略，其他 text/shape 必填。',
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
                '元素尺寸，宽高必须大于 0。启用自动 layout、insertMode 或 autoSize 时可省略，其他 text/shape 必填。',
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
              description:
                '连线起点:引用同批节点的 tempId，同批允许前向引用，已有节点请用 connect_elements',
            },
            toTempId: {
              type: 'string',
              description:
                '连线终点:引用同批节点的 tempId，同批允许前向引用，已有节点请用 connect_elements',
            },
            fromAnchor: {
              type: 'string',
              enum: ANCHOR_POSITIONS,
              description: '可选连线起点锚点(仅 connector)',
            },
            toAnchor: {
              type: 'string',
              enum: ANCHOR_POSITIONS,
              description: '可选连线终点锚点(仅 connector)',
            },
            style: {
              type: 'object',
              properties: arrowProperties,
              description:
                '可选样式键值，如 fill/stroke/color/fontSize/fontWeight/borderRadius/pathStyle:"bezier"。连线默认 arrowEnd=true（非流程的 bracket、swimlane 默认 false），反向需设置 arrowStart=true、arrowEnd=false。',
            },
          },
          required: ['kind', 'tempId'],
          if: { required: ['kind'], properties: { kind: { enum: ['connector'] } } },
          then: { required: ['fromTempId', 'toTempId'] },
          else: { required: ['text'] },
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
  readonly columns?: number
  readonly autoSize: boolean
  readonly avoidOverlap: boolean
}

function parseAndValidate(
  input: Readonly<Record<string, unknown>>,
  reserved?: Iterable<string>,
  local = false,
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

  const inserting = input.insertMode !== undefined
  if (inserting && (layout !== 'none' || input.avoidOverlap === false)) {
    return {
      ok: false,
      issue: {
        path: '/insertMode',
        message: '局部插入需要自动避让，请省略 layout 和 avoidOverlap',
      },
    }
  }
  const autoSize =
    inserting || (typeof input.autoSize === 'boolean' ? input.autoSize : layout !== 'none')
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
        if (layout === 'none' && !inserting && !local) {
          return {
            ok: false,
            issue: {
              path: `${base}/position`,
              message: `${label} 缺少 position 对象，请提供 x、y 坐标或启用自动布局 layout`,
            },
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
        if (layout === 'none' && !autoSize && !local) {
          return {
            ok: false,
            issue: {
              path: `${base}/size`,
              message: `${label} 缺少 size 对象，请提供正数 width、height 或设置 autoSize: true`,
            },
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
    if (kind !== 'connector' && hasExplicitSize && typeof text === 'string')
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
      isFlowStep: role !== undefined,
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
  const domainDefault = !isDomain(layout) || domainEndArrow(layout)
  // 连线端点引用:先收集整批定义，再解析引用，兼容先收到入边的流式预览
  const byTempId = new Map(drafts.map((draft) => [draft.tempId, draft]))
  const connections = new Set<string>()
  for (let index = 0; index < drafts.length; index += 1) {
    const draft = drafts[index]
    if (draft.kind !== 'connector') {
      continue
    }
    draft.style.arrowEnd ??= isFlow || domainDefault
    if (isFlow) draft.style.stroke ??= '#607D99'
    for (const field of ['fromTempId', 'toTempId'] as const) {
      const ref = draft[field]
      if (ref === undefined) {
        continue
      }
      const target = byTempId.get(ref)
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
    if (draft.fromTempId === draft.toTempId) {
      return {
        ok: false,
        issue: {
          path: `/elements/${index}/toTempId`,
          message: '禁止自环连线，请用不同节点的 tempId 指定起点与终点',
        },
      }
    }
    const signature = connectionSignature(
      draft.fromTempId!,
      draft.toTempId!,
      draft.text,
      draft.style,
    )
    if (connections.has(signature)) {
      return {
        ok: false,
        issue: {
          path: `/elements/${index}`,
          message: '同一批次已有相同起点、终点和标签的连线，请移除重复连线后重试',
        },
      }
    }
    connections.add(signature)
  }

  const columns = input.columns
  if (
    columns !== undefined &&
    (layout !== 'grid' ||
      typeof columns !== 'number' ||
      !Number.isInteger(columns) ||
      columns < 1 ||
      columns > drafts.filter((draft) => draft.kind === 'shape').length)
  ) {
    return {
      ok: false,
      issue: { path: '/columns', message: 'columns 仅用于 grid，请提供 1 到图形数量之间的整数' },
    }
  }
  if (isDomain(layout)) {
    const issue = domainLinks(layout, drafts, reserved)
    if (issue) {
      const columns = drafts.filter((d) => d.kind === 'text').length
      const count = drafts.filter((d) => d.kind === 'shape').length
      const missingHeaders =
        layout === 'swimlane' && columns > 1 && count > 0 && count % columns === 0
      const message = missingHeaders
        ? issue +
          '。若为 ' +
          columns +
          ' 个阶段和 ' +
          count +
          ' 张卡片，请在每行第一个单元格前增加独立的行头 shape，合计 ' +
          (count + count / columns) +
          ' 个 shape。若首条 text 是独立总标题，其余 ' +
          (columns - 1) +
          ' 个阶段已有行头，请将总标题单独创建。每行依次提供行头和各阶段正文，保留全部时间段，整批重试。'
        : issue
      return { ok: false, issue: { path: '/elements', message } }
    }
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
          ? connectorOnPath(path, {
              fromId: d.fromTempId!,
              toId: d.toTempId!,
              style: { arrowEnd: domainDefault, ...d.style },
            })
          : path.includes(d.tempId)
      )
        Object.assign(d.style, emphasis)
    }
  }
  return { ok: true, data: { drafts, layout, autoSize, avoidOverlap, columns } }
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

/** 试算和提交使用同一份元素数据，id 与 type 由创建计划提供。 */
function buildElementData(
  draft: MutableLayoutDraft,
  endpoints?: { readonly fromId: string; readonly toId: string },
): Record<string, unknown> {
  const element: Record<string, unknown> = {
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
  reserved?: readonly string[],
): ReadonlyMap<string, string> {
  const realIdOf = new Map<string, string>()
  for (const draft of drafts) {
    realIdOf.set(draft.tempId, reserved?.[realIdOf.size] ?? ctx.tempIds.allocateRealId())
  }
  return realIdOf
}

// 试算和提交共享同一份插入、推挤与布局计划。
function prepareBatch(
  { drafts, layout, autoSize, avoidOverlap, columns }: ParsedCreateElements,
  call: ToolCall,
  ctx: ToolExecutionContext,
): InsertionPlan & { scopeWarnings?: string[]; anchors?: Map<string, string> } {
  const existing = ctx.store.getDocument().elements
  if (ctx.mentionScope?.restricted) {
    if (call.input.insertMode !== undefined) {
      return {
        issue: {
          path: '/insertMode',
          message: '局部编辑禁止顺延其他节点，请移除 insertMode 并仅补充附注。',
        },
        updates: [],
      }
    }
    // 附注只需测量尺寸，位置由锚点确定，跳过全局网格和推挤。
    const issue = applyCreateElementsLayout(drafts, {
      layout: 'none',
      autoSize: true,
      avoidOverlap: false,
      existingElements: existing,
    })
    if (issue) return { issue, updates: [] }
    const placement = placeLocalNotes(drafts, call.input.elements, existing, ctx.mentionScope)
    return { ...placement, updates: [] }
  }
  const nodes = Object.values(existing)
  // 手写坐标先测量再为旧行预留空间，最后才做显式请求的整批避让。
  const issue = applyCreateElementsLayout(drafts, {
    layout,
    columns,
    autoSize,
    avoidOverlap: layout !== 'none' && avoidOverlap,
    existingElements: existing,
  })
  if (issue) return { issue, updates: [] }
  if (layout !== 'none') return { issue: null, updates: [] }
  const fixed = call.input.avoidOverlap === false
  const insertion = fixed ? undefined : planInsertion(drafts, call.input, nodes)
  if (insertion) return insertion
  // 已经为标题整体平移的子卡不能再按单张卡推挤或整批搬出容器。
  const shifted = shiftForExistingTitles(drafts, nodes, avoidOverlap)
  const free = drafts.filter((d) => !shifted.has(d))
  const added = free.filter((d) => d.kind === 'shape' && d.hasExplicitPosition)
  const updates = fixed ? [] : reserveRows(nodes, added)
  const positioned = { ...existing }
  for (const u of updates) positioned[u.id] = { ...existing[u.id]!, position: u.data.position }
  if (avoidOverlap) {
    // 主动添加的分区覆盖旧卡片属于预期包含关系，不能把底框整体搬到画布下方。
    resolveOverlaps(
      free.filter((d) => d.kind !== 'shape' || !groupsExistingCards(d, nodes)),
      positioned,
    )
  }
  const obstacles = Object.values(positioned).filter(
    (el) => el.type !== 'scene' && el.type !== 'connector',
  )
  for (const [child, frameId] of shifted) {
    const frame = positioned[frameId]!
    const occupied = obstacles.some(
      (el) => el !== frame && !containsChild(el, frame) && overlaps(child, el),
    )
    const collision = drafts.some((other) => {
      if (other === child || other.kind === 'connector' || !overlaps(child, other)) return false
      if (shifted.get(other) !== frameId) return !containsChild(other, frame)
      return avoidOverlap && !containsChild(other, child) && !containsChild(child, other)
    })
    if (occupied || collision || !containsChild(frame, child))
      return {
        issue: {
          path: '/elements/' + drafts.indexOf(child),
          message: '已有容器标题下方空间不足，请先扩大容器或调整子卡位置。',
        },
        updates: [],
      }
  }
  return { issue: null, updates }
}

/** 试算与提交共用一份计划。拆分旧边时保留旧边 ID 及标签，追加一条无标签的后半段。 */
const insertionPreviews = new WeakMap<ToolExecutionContext['tempIds'], Map<string, string[]>>()
function planBatch(call: ToolCall, ctx: ToolExecutionContext, preview = false) {
  const parsed = parseAndValidate(
    call.input,
    ctx.tempIds.bindings().keys(),
    ctx.mentionScope?.restricted,
  )
  if (!parsed.ok) return { issue: parsed.issue }
  const { drafts } = parsed.data
  const reused = findReusedTempId(drafts, ctx)
  if (reused) return { issue: reused }
  const { issue, updates, scopeWarnings, split, anchors, branches, before } = prepareBatch(
    parsed.data,
    call,
    ctx,
  )
  if (issue) return { issue }

  // 插入试算只预留 ID，不提前绑定临时引用。提交时仍重新检查当前文档、锚点和碰撞。
  const extraLinks = before || (split && !split.continuation) ? 1 : (branches?.length ?? 0)
  const reserveIds = extraLinks > 0 || split !== undefined
  const key = reserveIds ? JSON.stringify([call.callId, call.input]) : ''
  const previews = insertionPreviews.get(ctx.tempIds) ?? new Map<string, string[]>()
  const reserved = reserveIds ? previews.get(key) : undefined
  const existing = ctx.store.getDocument().elements
  const ids =
    reserved?.length === drafts.length + extraLinks && reserved.every((id) => !existing[id])
      ? reserved
      : undefined
  const realIdOf = allocateRealIds(drafts, ctx, ids)
  const creates = drafts.map((draft) => {
    const id = realIdOf.get(draft.tempId)!
    const endpoints =
      draft.kind === 'connector'
        ? { fromId: realIdOf.get(draft.fromTempId!)!, toId: realIdOf.get(draft.toTempId!)! }
        : undefined
    return { id, type: draft.kind, data: buildElementData(draft, endpoints) }
  })
  const links = (branches ?? []).map(({ fromId, target }) => ({
    fromId,
    toId: realIdOf.get(target.tempId)!,
    fromAnchor: 'auto',
    toAnchor: 'auto',
  }))
  if (before) {
    const stepId = creates[0]!.id
    for (const { id, pointsToStart, ...anchors } of before.incoming) {
      updates.push({
        id,
        type: 'connector',
        data: storedLinkPatch(pointsToStart, { toId: stepId, ...anchors }),
      })
    }
    links.push({
      fromId: stepId,
      toId: before.target.id,
      fromAnchor: before.horizontal ? 'right' : 'bottom',
      toAnchor: before.horizontal ? 'left' : 'top',
    })
  }
  for (const link of links) {
    creates.push({
      id: ids?.[creates.length] ?? ctx.tempIds.allocateRealId(),
      type: 'connector',
      data: {
        ...link,
        style: { arrowEnd: true },
        position: { x: 0, y: 0 },
        size: { width: 0, height: 0 },
      },
    })
  }
  let roadmapLinks
  if (split) {
    const { edge, continuation, milestone, reversed, turnsDown } = split
    const fromAnchor = reversed ? 'left' : 'right'
    const toAnchor = reversed ? 'right' : 'left'
    const outgoing: { fromAnchor: AnchorPosition; toAnchor: AnchorPosition } = turnsDown
      ? { fromAnchor: 'bottom', toAnchor: 'top' }
      : { fromAnchor, toAnchor }
    const insertedId = realIdOf.get(milestone.tempId)!
    const secondId = continuation?.id ?? ids?.[creates.length] ?? ctx.tempIds.allocateRealId()
    roadmapLinks = [
      { id: edge.id, fromId: edge.fromId, toId: insertedId, text: edge.text ?? '' },
      { id: secondId, fromId: insertedId, toId: edge.toId, text: continuation?.text ?? '' },
    ]
    updates.push({
      id: edge.id,
      type: 'connector',
      data: storedLinkPatch(edge.pointsToStart, { toId: insertedId, fromAnchor, toAnchor }),
    })
    if (continuation) {
      updates.push({
        id: continuation.id,
        type: 'connector',
        data: storedLinkPatch(continuation.pointsToStart, { fromId: insertedId, ...outgoing }),
      })
    } else
      creates.push({
        id: secondId,
        type: 'connector',
        data: {
          ...storedLinkPatch(edge.pointsToStart, {
            fromId: insertedId,
            toId: edge.toId,
            ...outgoing,
          }),
          style: { ...edge.style },
          position: { x: 0, y: 0 },
          size: { width: 0, height: 0 },
        },
      })
  }
  // 连线、说明和渲染均以整批变更后的文档为准，包括同批新卡和本次顺移的旧卡。
  const projected = { ...existing }
  const changed = new Set<string>()
  for (const { id, type, data } of [...creates, ...updates]) {
    projected[id] = { ...existing[id], id, type, ...data } as CanvasElement
    changed.add(id)
  }
  if (before || split) {
    const conflict = flowConnectorConflict(
      projected,
      changed,
      before ? { id: creates[0]!.id, axis: before.horizontal ? 'x' : 'y' } : undefined,
    )
    if (conflict)
      return {
        issue: {
          path: '/insertMode',
          message: '插入后路径折返、连线或标签与卡片冲突，请核对 ' + conflict.id,
        },
      }
  }
  const placed = Object.values(projected)
  const changedCards = placed.filter(
    (n) => changed.has(n.id) && n.type !== 'connector' && n.type !== 'scene',
  )
  for (const frame of placed) {
    if (
      frame.type !== 'shape' ||
      frame.sceneId ||
      frame.shapeKind !== 'rectangle' ||
      !frame.text.trim()
    )
      continue
    if (!changed.has(frame.id) && !changedCards.some((card) => containsChild(frame, card))) continue
    if (partitionTitleBox(frame, frame.text, frame.style.fontSize ?? 14, placed) === null) {
      const index = creates.findIndex((n) => n.id === frame.id)
      return {
        issue: {
          path: index < 0 ? '/elements' : '/elements/' + index,
          message: '底框内的卡片占用了标题和说明区域，请扩大底框或把说明放到卡片下方。',
        },
      }
    }
  }
  if (reserveIds) {
    if (preview) {
      previews.set(
        key,
        creates.map((el) => el.id),
      )
      insertionPreviews.set(ctx.tempIds, previews)
    } else previews.delete(key)
  }
  const plan = {
    toolName: createElementsTool.name,
    callId: call.callId,
    creates,
    updates,
    deletes: [],
  }
  return { issue: null, plan, realIdOf, scopeWarnings, anchors, roadmapLinks, before }
}

/** create_elements 处理器:execute 写 store,dryRun 只产出计划(M1-C 流程)。 */
export const createElementsHandler: BuiltinToolHandler = {
  async execute(call: ToolCall, ctx: ToolExecutionContext): Promise<ToolExecutionResult> {
    const batch = planBatch(call, ctx)
    if (batch.issue) return invalidParams(call, batch.issue)
    const {
      plan: { creates, updates },
      realIdOf,
      scopeWarnings,
      roadmapLinks,
    } = batch
    const operations: CanvasOperation[] = []
    // 先创建新节点，再接入已有主线，以便事务回放时引用均已就绪。
    for (const { id, type, data } of [...creates].sort(
      (a, b) => Number(a.type === 'connector') - Number(b.type === 'connector'),
    )) {
      operations.push({ kind: 'create', element: { id, type, ...data } })
    }
    for (const update of updates) {
      operations.push({ kind: 'update', elementId: update.id, patch: update.data })
    }
    const affectedIds = [...creates, ...updates].map(({ id }) => id)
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
    for (const [tempId, realId] of realIdOf) {
      ctx.tempIds.bind(tempId, realId)
      const anchor = batch.anchors?.get(tempId)
      if (anchor) ctx.mentionScope?.noteAnchors.set(realId, anchor)
    }

    return {
      ok: true,
      toolName: createElementsTool.name,
      callId: call.callId,
      affectedIds,
      transaction,
      summary: batch.before
        ? '已在「' +
          batch.before.target.text +
          '」前插入步骤，改接 ' +
          batch.before.incoming.length +
          ' 条正向入边，已接回原步骤'
        : roadmapLinks
          ? '里程碑已插入，前后两段主线均已接通'
          : `已创建 ${creates.length} 个元素`,
      ...(roadmapLinks && { output: { roadmapLinks } }),
      ...(scopeWarnings && { output: { scopeWarnings } }),
    }
  },

  async dryRun(call: ToolCall, ctx: ToolExecutionContext): Promise<DryRunResult> {
    const batch = planBatch(call, ctx, true)
    if (batch.issue) return { kind: 'error', error: invalidParams(call, batch.issue) }
    return { kind: 'plan', plan: batch.plan }
  },
}
