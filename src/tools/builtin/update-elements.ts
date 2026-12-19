import { emphasis } from '../../canvas/layout/domain'
import { connectorOnPath } from '../../canvas/layout/connectorDirection'
import { pushDownstream } from '../../canvas/layout/spatial'
import { fitCard, normalizeLabel } from '../../canvas/layout/measure'
/** 内置工具 update_elements:按真实元素 ID 修改已有元素,避免重复创建。 */

import { createHlc } from '../../shared/transaction'
import { createId } from '../../shared/id'
import type { CanvasElement, ShapeKind } from '../../shared/element'
import type { AttributedTransaction, CanvasOperation } from '../transaction'
import type {
  DryRunResult,
  PlannedElement,
  ToolCall,
  ToolDefinition,
  ToolExecutionFailure,
  ToolExecutionResult,
} from '../protocol'
import type { BuiltinToolHandler, ToolExecutionContext } from '../registry'
import type { SchemaIssue } from '../validate'
import { requireFiniteNumber, requireNonBlankText, requirePositiveNumber } from '../validate'
import { ANCHOR_POSITIONS, isPlainObject } from './create-elements'
import { arrowProperties } from './connect-elements'
import { validateSceneSpec } from '../../canvas/layout/validate'

const SHAPE_KINDS: readonly ShapeKind[] = [
  'rectangle',
  'circle',
  'diamond',
  'triangle',
  'hexagon',
  'star',
]

interface UpdateDraft {
  readonly element: CanvasElement
  readonly patch: Record<string, unknown>
}

export const updateElementsTool: ToolDefinition = {
  name: 'update_elements',
  description:
    '修改画布上已经存在的元素,必须使用元素的真实 elementId。' +
    '移动、改尺寸、改文本、改样式、改图形种类都使用本工具;不要为了修改而重复 create_elements。' +
    '支持批量修改,所有修改构成一条事务。' +
    'scene 元素可以改 spec/title,改完后用 reflow_scene 按新 spec 重排;不要逐个改场景子元素。',
  inputSchema: {
    type: 'object',
    properties: {
      highlightPath: {
        type: 'array',
        items: { type: 'string' },
        description: '按顺序传入已有节点 ID，同步强调沿途节点及连线。仅高亮时传 updates: []。',
      },
      updates: {
        type: 'array',
        description: '每项提供 elementId 和要修改的字段，仅在提供非空 highlightPath 时可传空数组',
        items: {
          type: 'object',
          properties: {
            elementId: { type: 'string', description: '要修改的真实元素 ID' },
            position: {
              type: 'object',
              properties: {
                x: { type: 'number', description: '横坐标' },
                y: { type: 'number', description: '纵坐标' },
              },
              required: ['x', 'y'],
              additionalProperties: false,
            },
            size: {
              type: 'object',
              properties: {
                width: { type: 'number', description: '宽度(>0)' },
                height: { type: 'number', description: '高度(>0)' },
              },
              required: ['width', 'height'],
              additionalProperties: false,
            },
            text: { type: 'string', description: '展示文本或连线标签(text/shape/connector)' },
            fromAnchor: { type: 'string', enum: ANCHOR_POSITIONS, description: '连线起点锚点' },
            toAnchor: { type: 'string', enum: ANCHOR_POSITIONS, description: '连线终点锚点' },
            shapeKind: {
              type: 'string',
              enum: ['rectangle', 'circle', 'diamond', 'triangle', 'hexagon', 'star'],
              description: '新的图形种类(仅 shape)',
            },
            style: {
              type: 'object',
              properties: arrowProperties,
              description: '样式 patch;会与已有 style 合并',
            },
            spec: {
              type: 'object',
              description: '仅 scene:更新场景 SceneSpec;随后调用 reflow_scene 重排',
            },
            title: {
              type: 'string',
              description: '仅 scene:更新场景标题',
            },
          },
          required: ['elementId'],
          additionalProperties: false,
        },
      },
    },
    required: ['updates'],
    // 只有显式传入非空路径的高亮操作可以省去修改项。
    if: {
      required: ['highlightPath'],
      properties: { highlightPath: { type: 'array', minItems: 1 } },
    },
    else: { properties: { updates: { minItems: 1, items: { minProperties: 2 } } } },
    additionalProperties: false,
  },
}

function invalid(call: ToolCall, issue: SchemaIssue): ToolExecutionFailure {
  return {
    ok: false,
    toolName: updateElementsTool.name,
    callId: call.callId,
    code: 'invalid_params',
    message: issue.message,
    path: issue.path,
  }
}

function validate(call: ToolCall, ctx: ToolExecutionContext): UpdateDraft[] | ToolExecutionFailure {
  const path = call.input.highlightPath
  let rawUpdates = call.input.updates
  if (Array.isArray(path) && Array.isArray(rawUpdates)) {
    const nodes = ctx.store.getDocument().elements
    const index = path.findIndex((id) => {
      const node = typeof id === 'string' ? nodes[id] : undefined
      return node?.type !== 'shape' && node?.type !== 'text'
    })
    if (index !== -1)
      return invalid(call, {
        path: '/highlightPath/' + index,
        message: '高亮路径只能引用已有文本或图形的真实 ID，请更正第 ' + (index + 1) + ' 项',
      })
    const updates = [...rawUpdates]
    const indexById = new Map(updates.map((entry, i) => [entry?.elementId, i]))
    for (const n of Object.values(nodes)) {
      const updateIndex = indexById.get(n.id)
      const entry = updateIndex === undefined ? undefined : updates[updateIndex]
      // 同批修改箭头时，按修改后的方向匹配路径。
      const matched =
        n.type === 'connector'
          ? connectorOnPath(path, { ...n, style: { ...n.style, ...entry?.style } })
          : path.includes(n.id)
      if (!matched) continue
      if (updateIndex === undefined) updates.push({ elementId: n.id, style: emphasis })
      else if (entry.style === undefined || isPlainObject(entry.style))
        updates[updateIndex] = { ...entry, style: { ...entry.style, ...emphasis } }
    }
    rawUpdates = updates
  }
  if (!Array.isArray(rawUpdates) || rawUpdates.length === 0) {
    return invalid(call, {
      path: '/updates',
      message: 'updates 必须是非空数组:请提供至少一个待修改元素',
    })
  }
  const document = ctx.store.getDocument()
  const seen = new Set<string>()
  const drafts: UpdateDraft[] = []

  for (let index = 0; index < rawUpdates.length; index += 1) {
    const base = `/updates/${index}`
    const raw = rawUpdates[index]
    if (!isPlainObject(raw)) {
      return invalid(call, { path: base, message: `第 ${index + 1} 个修改必须是对象` })
    }
    const elementId = raw.elementId
    if (typeof elementId !== 'string' || elementId === '') {
      return invalid(call, { path: `${base}/elementId`, message: 'elementId 必须是非空字符串' })
    }
    if (seen.has(elementId)) {
      return invalid(call, { path: `${base}/elementId`, message: `elementId '${elementId}' 重复` })
    }
    seen.add(elementId)
    const element = document.elements[elementId]
    if (element === undefined) {
      return invalid(call, {
        path: `${base}/elementId`,
        message: `元素 '${elementId}' 不存在:请使用当前画布上下文中的真实 ID,不要臆造`,
      })
    }

    const patch: Record<string, unknown> = {}
    if (raw.position !== undefined) {
      if (!isPlainObject(raw.position)) {
        return invalid(call, { path: `${base}/position`, message: 'position 必须是对象' })
      }
      for (const key of ['x', 'y'] as const) {
        const issue = requireFiniteNumber(
          raw.position[key],
          `${base}/position/${key}`,
          `position.${key}`,
        )
        if (issue !== undefined) return invalid(call, issue)
      }
      patch.position = { x: raw.position.x, y: raw.position.y }
    }
    if (raw.size !== undefined) {
      if (!isPlainObject(raw.size)) {
        return invalid(call, { path: `${base}/size`, message: 'size 必须是对象' })
      }
      for (const key of ['width', 'height'] as const) {
        const issue = requirePositiveNumber(raw.size[key], `${base}/size/${key}`, `size.${key}`)
        if (issue !== undefined) return invalid(call, issue)
      }
      patch.size = { width: raw.size.width, height: raw.size.height }
    }
    for (const key of ['fromAnchor', 'toAnchor'] as const) {
      const side = raw[key]
      if (side === undefined) continue
      if (element.type !== 'connector' || !ANCHOR_POSITIONS.some((value) => value === side)) {
        return invalid(call, { path: base + '/' + key, message: '请仅为连线指定有效锚点' })
      }
      patch[key] = side
    }
    if (raw.text !== undefined) {
      if (element.type === 'scene' || element.type === 'image') {
        return invalid(call, {
          path: base + '/text',
          message: '只有图形、文字和连线可以设置 text',
        })
      }
      const text = typeof raw.text === 'string' ? normalizeLabel(raw.text) : raw.text
      const issue = requireNonBlankText(text, `${base}/text`, 'text')
      if (issue !== undefined) return invalid(call, issue)
      patch.text = text
    }
    if (raw.spec !== undefined) {
      if (element.type !== 'scene') {
        return invalid(call, { path: `${base}/spec`, message: '只有 scene 元素可以更新 spec' })
      }
      if (!isPlainObject(raw.spec)) {
        return invalid(call, { path: `${base}/spec`, message: 'spec 必须是对象' })
      }
      const checked = validateSceneSpec(raw.spec)
      if (!checked.ok) {
        return invalid(call, {
          path: `${base}/spec${checked.issue.path}`,
          message: checked.issue.message,
        })
      }
      patch.spec = checked.spec
    }
    if (raw.title !== undefined) {
      if (element.type !== 'scene') {
        return invalid(call, { path: `${base}/title`, message: '只有 scene 元素可以更新 title' })
      }
      const issue = requireNonBlankText(raw.title, `${base}/title`, '场景标题')
      if (issue !== undefined) return invalid(call, issue)
      patch.title = raw.title
    }
    if (raw.shapeKind !== undefined) {
      if (element.type !== 'shape') {
        return invalid(call, {
          path: `${base}/shapeKind`,
          message: '只有 shape 元素可以修改 shapeKind',
        })
      }
      if (
        typeof raw.shapeKind !== 'string' ||
        !(SHAPE_KINDS as readonly string[]).includes(raw.shapeKind)
      ) {
        return invalid(call, {
          path: `${base}/shapeKind`,
          message: 'shapeKind 必须是 rectangle/circle/diamond/triangle/hexagon/star 之一',
        })
      }
      patch.shapeKind = raw.shapeKind
    }
    if (raw.style !== undefined) {
      if (!isPlainObject(raw.style)) {
        return invalid(call, { path: `${base}/style`, message: 'style 必须是对象' })
      }
      patch.style = { ...element.style, ...raw.style }
    }
    if (Object.keys(patch).length === 0) {
      return invalid(call, {
        path: base,
        message: '每个 update 至少提供一个要修改的字段，如 text、style 或连线锚点',
      })
    }
    if (
      (element.type === 'shape' || element.type === 'text') &&
      (patch.text ||
        patch.size ||
        patch.shapeKind ||
        (isPlainObject(raw.style) &&
          raw.style.fontSize !== undefined &&
          raw.style.fontSize !== element.style.fontSize))
    ) {
      const card = { ...element, ...patch } as typeof element
      // 位置更新可能同时回传原尺寸，独立标题应保留用户设置的行高。
      if (
        card.type === 'shape' ||
        card.text !== element.text ||
        card.size.width !== element.size.width ||
        card.size.height !== element.size.height ||
        card.style.fontSize !== element.style.fontSize
      ) {
        const diamond = card.type === 'shape' && card.shapeKind === 'diamond'
        const size = fitCard(card.size, card.text, diamond, card.style.fontSize)
        if (size.width !== card.size.width || size.height !== card.size.height) patch.size = size
      }
    }
    drafts.push({ element, patch })
  }
  const changed = new Map<string, CanvasElement>()
  for (const { element, patch } of drafts)
    if (!element.sceneId && (patch.position || patch.size))
      changed.set(element.id, { ...element, ...patch } as CanvasElement)
  if (changed.size && !ctx.mentionScope?.restricted) {
    pushDownstream(Object.values(document.elements), changed)
    for (const [id, n] of changed) {
      const existing = drafts.find((d) => d.element.id === id)
      if (existing) existing.patch.position = n.position
      else drafts.push({ element: document.elements[id]!, patch: { position: n.position } })
    }
  }
  return drafts
}

function buildOperations(drafts: readonly UpdateDraft[]): CanvasOperation[] {
  return drafts.map((draft) => ({
    kind: 'update' as const,
    elementId: draft.element.id,
    patch: draft.patch,
  }))
}

function success(
  call: ToolCall,
  ctx: ToolExecutionContext,
  drafts: readonly UpdateDraft[],
): ToolExecutionResult {
  const transaction: AttributedTransaction = {
    id: createId('txn'),
    origin: 'agent',
    actorId: ctx.actorId,
    episode: ctx.episode,
    hlc: createHlc(),
    operations: buildOperations(drafts),
  }
  const applied = ctx.store.apply(transaction)
  return {
    ok: true,
    toolName: updateElementsTool.name,
    callId: call.callId,
    affectedIds: applied.affectedIds,
    transaction,
    summary: `已更新 ${drafts.length} 个元素`,
  }
}

export const updateElementsHandler: BuiltinToolHandler = {
  async execute(call, ctx) {
    const result = validate(call, ctx)
    if (!Array.isArray(result)) return result
    return success(call, ctx, result)
  },
  async dryRun(call, ctx): Promise<DryRunResult> {
    const result = validate(call, ctx)
    if (!Array.isArray(result)) return { kind: 'error', error: result }
    const updates: PlannedElement[] = result.map((draft) => ({
      id: draft.element.id,
      type: draft.element.type,
      data: draft.patch,
    }))
    return {
      kind: 'plan',
      plan: {
        toolName: updateElementsTool.name,
        callId: call.callId,
        creates: [],
        updates,
        deletes: [],
      },
    }
  },
}
