/**
 * 内置工具 connect_elements：按真实元素 ID 批量创建连接线。
 *
 * 复用 shared/geometry 的锚点推导与端点计算：
 * - 仅允许连接画布中已有的可见节点（text / shape / image）；
 * - 禁止自环、悬挂引用、指向 connector 或 scene、以及重复连线；
 * - 未显式指定锚点时自动推导四向正交锚点，单条归因事务写入，dryRun 零副作用。
 */

import { directedConnector } from '../../canvas/layout/connectorDirection'
import { normalizeLabel } from '../../canvas/layout/measure'
import type {
  AnchorPosition,
  CanvasElement,
  ConnectorElement,
  ConnectorElementStyle,
} from '../../shared/element'
import { computeConnectorEndpoints, resolveConnectorSide } from '../../shared/geometry'
import { createId } from '../../shared/id'
import { createHlc } from '../../shared/transaction'
import type {
  DryRunResult,
  PlannedElement,
  ToolCall,
  ToolDefinition,
  ToolExecutionFailure,
  ToolExecutionResult,
} from '../protocol'
import type { BuiltinToolHandler, ToolExecutionContext } from '../registry'
import type { AttributedTransaction, CanvasOperation } from '../transaction'
import { requireNonBlankText, type SchemaIssue } from '../validate'

const MAX_CONNECTIONS = 50

const VALID_ANCHORS: ReadonlySet<AnchorPosition> = new Set([
  'top',
  'right',
  'bottom',
  'left',
  'center',
  'auto',
])

const VALID_STROKE_STYLES = new Set(['solid', 'dashed'])

export const arrowProperties = {
  arrowStart: { type: 'boolean' },
  arrowEnd: { type: 'boolean' },
}

interface ConnectionDraft {
  readonly fromElement: CanvasElement
  readonly toElement: CanvasElement
  readonly fromAnchor: AnchorPosition
  readonly toAnchor: AnchorPosition
  readonly text?: string
  readonly style: ConnectorElementStyle
}

export const connectElementsTool: ToolDefinition = {
  name: 'connect_elements',
  description:
    '为画布上已经存在的可见元素（text / shape / image）之间批量创建连线（connector）。' +
    '必须使用真实 elementId；禁止自环、禁止指向连线或场景元数据元素。' +
    '未传 fromAnchor/toAnchor 时按两端元素相对方位自动推导四向正交锚点；整批操作在一条事务中原子写入。',
  inputSchema: {
    type: 'object',
    properties: {
      connections: {
        type: 'array',
        minItems: 1,
        maxItems: MAX_CONNECTIONS,
        description: `待建立的连接清单，1-${MAX_CONNECTIONS} 项`,
        items: {
          type: 'object',
          properties: {
            fromId: { type: 'string', description: '起点元素的真实 elementId' },
            toId: { type: 'string', description: '终点元素的真实 elementId' },
            fromAnchor: {
              type: 'string',
              enum: ['top', 'right', 'bottom', 'left', 'center', 'auto'],
              description: '可选起点锚点，缺省按几何方位自动推导正交锚点',
            },
            toAnchor: {
              type: 'string',
              enum: ['top', 'right', 'bottom', 'left', 'center', 'auto'],
              description: '可选终点锚点，缺省按几何方位自动推导正交锚点',
            },
            text: { type: 'string', description: '可选连线标签文本（提供时须非空白）' },
            style: {
              type: 'object',
              description:
                '可选连线样式。默认 arrowEnd=true，反向需设置 arrowStart=true、arrowEnd=false。',
              properties: {
                stroke: { type: 'string' },
                strokeWidth: { type: 'number', description: '线宽，必须为正数' },
                strokeStyle: { type: 'string', enum: [...VALID_STROKE_STYLES] },
                ...arrowProperties,
                opacity: { type: 'number', description: '不透明度，取值 0 到 1' },
              },
              additionalProperties: true,
            },
          },
          required: ['fromId', 'toId'],
          additionalProperties: false,
        },
      },
    },
    required: ['connections'],
    additionalProperties: false,
  },
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function invalid(call: ToolCall, issue: SchemaIssue): ToolExecutionFailure {
  return {
    ok: false,
    toolName: connectElementsTool.name,
    callId: call.callId,
    code: 'invalid_params',
    message: issue.message,
    path: issue.path,
  }
}

function elementCenter(element: CanvasElement): { readonly x: number; readonly y: number } {
  return {
    x: element.position.x + element.size.width / 2,
    y: element.position.y + element.size.height / 2,
  }
}

function isConnectableElement(element: CanvasElement): boolean {
  return element.type === 'text' || element.type === 'shape' || element.type === 'image'
}

/** 同一有向边可以有不同的业务标签。ID 与标签内的标点不参与分隔。 */
export function connectionSignature(
  fromId: string,
  toId: string,
  text: string | undefined,
  style: ConnectorElementStyle,
): string {
  const edge = directedConnector({ fromId, toId, style })
  const label = (text ?? '').trim()
  if (edge) return JSON.stringify(['directed', edge.fromId, edge.toId, label])
  // 无向和双向连线均不受存储顺序影响，但二者表达的关系不同。
  return JSON.stringify([style.arrowStart ? 'both' : 'none', [fromId, toId].sort(), label])
}

function parseAnchor(
  raw: unknown,
  path: string,
  fallback: AnchorPosition,
):
  | { readonly ok: true; readonly value: AnchorPosition }
  | { readonly ok: false; readonly issue: SchemaIssue } {
  if (raw === undefined) return { ok: true, value: fallback }
  if (typeof raw !== 'string' || !VALID_ANCHORS.has(raw as AnchorPosition)) {
    return {
      ok: false,
      issue: {
        path,
        message: '锚点必须是 top/right/bottom/left/center/auto 之一',
      },
    }
  }
  return { ok: true, value: raw as AnchorPosition }
}

function parseStyle(
  raw: unknown,
  basePath: string,
):
  | { readonly ok: true; readonly style: ConnectorElementStyle }
  | { readonly ok: false; readonly issue: SchemaIssue } {
  if (raw === undefined) {
    return { ok: true, style: { arrowEnd: true } }
  }
  if (!isPlainObject(raw)) {
    return { ok: false, issue: { path: `${basePath}/style`, message: 'style 必须是对象' } }
  }
  const style: Record<string, unknown> = { arrowEnd: true }
  for (const [key, value] of Object.entries(raw)) {
    if (key === 'stroke') {
      if (typeof value !== 'string' || value.trim() === '') {
        return {
          ok: false,
          issue: { path: `${basePath}/style/stroke`, message: 'style.stroke 必须是非空颜色字符串' },
        }
      }
      style.stroke = value
    } else if (key === 'strokeWidth') {
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
        return {
          ok: false,
          issue: { path: `${basePath}/style/strokeWidth`, message: 'style.strokeWidth 必须是正数' },
        }
      }
      style.strokeWidth = value
    } else if (key === 'strokeStyle') {
      if (typeof value !== 'string' || !VALID_STROKE_STYLES.has(value)) {
        return {
          ok: false,
          issue: {
            path: `${basePath}/style/strokeStyle`,
            message: 'style.strokeStyle 必须是 solid 或 dashed',
          },
        }
      }
      style.strokeStyle = value
    } else if (key === 'arrowStart' || key === 'arrowEnd') {
      if (typeof value !== 'boolean') {
        return {
          ok: false,
          issue: { path: `${basePath}/style/${key}`, message: `style.${key} 必须是布尔值` },
        }
      }
      style[key] = value
    } else if (key === 'opacity') {
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
        return {
          ok: false,
          issue: {
            path: `${basePath}/style/opacity`,
            message: 'style.opacity 必须是 0 到 1 的数值',
          },
        }
      }
      style.opacity = value
    } else {
      style[key] = value
    }
  }
  return { ok: true, style: style as ConnectorElementStyle }
}

function validateAndPlan(
  call: ToolCall,
  ctx: ToolExecutionContext,
):
  | { readonly ok: true; readonly drafts: readonly ConnectionDraft[] }
  | { readonly ok: false; readonly error: ToolExecutionFailure } {
  const rawConnections = call.input.connections
  if (
    !Array.isArray(rawConnections) ||
    rawConnections.length === 0 ||
    rawConnections.length > MAX_CONNECTIONS
  ) {
    return {
      ok: false,
      error: invalid(call, {
        path: '/connections',
        message: `connections 必须是包含 1-${MAX_CONNECTIONS} 项的非空数组`,
      }),
    }
  }

  const document = ctx.store.getDocument()
  const existingSignatures = new Set<string>()
  for (const element of Object.values(document.elements)) {
    if (element.type === 'connector') {
      existingSignatures.add(
        connectionSignature(element.fromId, element.toId, element.text, element.style),
      )
    }
  }

  const drafts: ConnectionDraft[] = []
  for (let index = 0; index < rawConnections.length; index += 1) {
    const basePath = `/connections/${index}`
    const item = rawConnections[index]
    if (!isPlainObject(item)) {
      return { ok: false, error: invalid(call, { path: basePath, message: '连接项必须是对象' }) }
    }

    const fromId = item.fromId
    const toId = item.toId
    if (typeof fromId !== 'string' || fromId.trim() === '') {
      return {
        ok: false,
        error: invalid(call, { path: `${basePath}/fromId`, message: 'fromId 必须是非空字符串' }),
      }
    }
    if (typeof toId !== 'string' || toId.trim() === '') {
      return {
        ok: false,
        error: invalid(call, { path: `${basePath}/toId`, message: 'toId 必须是非空字符串' }),
      }
    }
    if (fromId === toId) {
      return {
        ok: false,
        error: invalid(call, {
          path: `${basePath}/toId`,
          message: `禁止自环连线: fromId 与 toId 不能同时指向 '${fromId}'`,
        }),
      }
    }

    const fromElement = document.elements[fromId]
    if (fromElement === undefined) {
      return {
        ok: false,
        error: invalid(call, {
          path: `${basePath}/fromId`,
          message: `起点元素 '${fromId}' 不存在:请使用上下文中的真实 elementId`,
        }),
      }
    }
    if (!isConnectableElement(fromElement)) {
      return {
        ok: false,
        error: invalid(call, {
          path: `${basePath}/fromId`,
          message: `起点元素 '${fromId}' 类型为 ${fromElement.type},仅支持连接可见节点(text/shape/image)`,
        }),
      }
    }

    const toElement = document.elements[toId]
    if (toElement === undefined) {
      return {
        ok: false,
        error: invalid(call, {
          path: `${basePath}/toId`,
          message: `终点元素 '${toId}' 不存在:请使用上下文中的真实 elementId`,
        }),
      }
    }
    if (!isConnectableElement(toElement)) {
      return {
        ok: false,
        error: invalid(call, {
          path: `${basePath}/toId`,
          message: `终点元素 '${toId}' 类型为 ${toElement.type},仅支持连接可见节点(text/shape/image)`,
        }),
      }
    }

    let text: string | undefined
    if (item.text !== undefined) {
      const issue = requireNonBlankText(item.text, `${basePath}/text`, '连线标签')
      if (issue !== undefined) {
        return { ok: false, error: invalid(call, issue) }
      }
      text = normalizeLabel(item.text as string).trim()
    }

    const parsedStyle = parseStyle(item.style, basePath)
    if (!parsedStyle.ok) {
      return { ok: false, error: invalid(call, parsedStyle.issue) }
    }

    const signature = connectionSignature(fromId, toId, text, parsedStyle.style)
    if (existingSignatures.has(signature)) {
      return {
        ok: false,
        error: invalid(call, {
          path: basePath,
          message: `存在重复连线 '${fromId}' -> '${toId}'${text === undefined ? '' : ` (${text})`}`,
        }),
      }
    }
    existingSignatures.add(signature)

    const defaultFromAnchor = resolveConnectorSide(fromElement, 'auto', elementCenter(toElement))
    const defaultToAnchor = resolveConnectorSide(toElement, 'auto', elementCenter(fromElement))
    const parsedFromAnchor = parseAnchor(
      item.fromAnchor,
      `${basePath}/fromAnchor`,
      defaultFromAnchor,
    )
    if (!parsedFromAnchor.ok) {
      return { ok: false, error: invalid(call, parsedFromAnchor.issue) }
    }
    const parsedToAnchor = parseAnchor(item.toAnchor, `${basePath}/toAnchor`, defaultToAnchor)
    if (!parsedToAnchor.ok) {
      return { ok: false, error: invalid(call, parsedToAnchor.issue) }
    }

    drafts.push({
      fromElement,
      toElement,
      fromAnchor: parsedFromAnchor.value,
      toAnchor: parsedToAnchor.value,
      ...(text === undefined ? {} : { text }),
      style: parsedStyle.style,
    })
  }

  return { ok: true, drafts }
}

function buildConnectorFromDraft(draft: ConnectionDraft, id: string): ConnectorElement {
  const endpoints = computeConnectorEndpoints(
    draft.fromElement,
    draft.toElement,
    draft.fromAnchor,
    draft.toAnchor,
  )
  const x = Math.min(endpoints.from.x, endpoints.to.x)
  const y = Math.min(endpoints.from.y, endpoints.to.y)
  return {
    id,
    type: 'connector',
    fromId: draft.fromElement.id,
    toId: draft.toElement.id,
    fromAnchor: draft.fromAnchor,
    toAnchor: draft.toAnchor,
    position: { x, y },
    size: {
      width: Math.abs(endpoints.to.x - endpoints.from.x),
      height: Math.abs(endpoints.to.y - endpoints.from.y),
    },
    ...(draft.text === undefined ? {} : { text: draft.text }),
    style: draft.style,
  }
}

export const connectElementsHandler: BuiltinToolHandler = {
  async execute(call: ToolCall, ctx: ToolExecutionContext): Promise<ToolExecutionResult> {
    const validated = validateAndPlan(call, ctx)
    if (!validated.ok) return validated.error

    const connectors = validated.drafts.map((draft) =>
      buildConnectorFromDraft(draft, createId('el')),
    )
    const operations: CanvasOperation[] = connectors.map((connector) => ({
      kind: 'create',
      element: connector,
    }))
    const transaction: AttributedTransaction = {
      id: createId('txn'),
      origin: 'agent',
      actorId: ctx.actorId,
      episode: ctx.episode,
      hlc: createHlc(),
      operations,
    }
    const applied = ctx.store.apply(transaction)
    return {
      ok: true,
      toolName: connectElementsTool.name,
      callId: call.callId,
      affectedIds: applied.affectedIds,
      transaction,
      summary: `已创建 ${connectors.length} 条连线`,
    }
  },

  async dryRun(call: ToolCall, ctx: ToolExecutionContext): Promise<DryRunResult> {
    const validated = validateAndPlan(call, ctx)
    if (!validated.ok) return { kind: 'error', error: validated.error }

    const creates: PlannedElement[] = validated.drafts.map((draft, index) => {
      const preview = buildConnectorFromDraft(draft, `preview-conn-${index + 1}`)
      return {
        id: preview.id,
        type: preview.type,
        data: { ...preview },
      }
    })
    return {
      kind: 'plan',
      plan: {
        toolName: connectElementsTool.name,
        callId: call.callId,
        creates,
        updates: [],
        deletes: [],
      },
    }
  },
}
