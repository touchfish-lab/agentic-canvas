/** arrange_elements 按网格、行列或有向依赖整理选定元素，一条事务只改位置。 */

import { directedConnectors } from '../../canvas/layout/connectorDirection'
import {
  computeConnectorAnchorUpdates,
  computeFlowLayoutUpdates,
  type ConnectorAnchorUpdate,
} from '../../canvas/layout/dagArrange'
import { keepGridInFrames } from '../../canvas/layout/partitionGrid'
import { overlaps } from '../../canvas/layout/spatial'
import { createHlc } from '../../shared/transaction'
import { createId } from '../../shared/id'
import type { CanvasElement, ConnectorElement } from '../../shared/element'
import { flowConnectorConflict } from './create-elements-insertion'
import type { AttributedTransaction, CanvasOperation } from '../transaction'
import type {
  DryRunResult,
  ToolCall,
  ToolDefinition,
  ToolExecutionFailure,
  ToolExecutionResult,
} from '../protocol'
import type { BuiltinToolHandler, ToolExecutionContext } from '../registry'

const LAYOUTS = ['grid', 'row', 'column', 'layered-lr', 'layered-tb'] as const
type ArrangeLayout = (typeof LAYOUTS)[number]
const SAFE = { left: 64, top: 96, right: 1136, bottom: 736 }
const DEFAULT_GAP = 28
const MAX_GAP = 120
const MAX_ELEMENTS = 50

export const arrangeElementsTool: ToolDefinition = {
  name: 'arrange_elements',
  description:
    '整理指定元素的位置。已有数据流追加读写分支后，传主线与旁路的全部节点 ID，用 layered-lr 向右或 layered-tb 向下按已有连线重排。省略标题、连线、分区和回路。普通对齐用网格、行或列。',
  inputSchema: {
    type: 'object',
    properties: {
      elementIds: {
        type: 'array',
        minItems: 2,
        maxItems: MAX_ELEMENTS,
        uniqueItems: true,
        description: `要整理的真实元素 ID，先去重，2-${MAX_ELEMENTS} 个，不能包含 connector/scene`,
        items: { type: 'string' },
      },
      layout: {
        type: 'string',
        enum: LAYOUTS,
        description: '分层按有向无环依赖排列，自动计算间距，省略 columns 和 gap。',
      },
      columns: { type: 'integer', description: 'grid 列数,可选' },
      gap: { type: 'number', description: `间距 8-${MAX_GAP},可选` },
    },
    required: ['elementIds', 'layout'],
    additionalProperties: false,
  },
}

function invalid(call: ToolCall, message: string, path: string): ToolExecutionFailure {
  return {
    ok: false,
    toolName: arrangeElementsTool.name,
    callId: call.callId,
    code: 'invalid_params',
    message,
    path,
  }
}

interface Arrangement {
  readonly targets: readonly CanvasElement[]
  readonly positions: ReadonlyMap<string, { x: number; y: number }>
  readonly connectorUpdates: readonly ConnectorAnchorUpdate[]
  readonly layout: ArrangeLayout
}

// 普通方阵可读时沿用原有列数。多节点流程过扁或过长时，以改动最少的列数回到可读范围。
function flowColumns(cards: readonly CanvasElement[], width: number, height: number, gap: number) {
  const count = cards.length
  const preferred = Math.ceil(Math.sqrt(count))
  const penalty = (cols: number) => {
    // 网格的末行或末列未必有最大卡片，空白单元格不能算进最终内容包围盒。
    const right = Math.max(...cards.map((card, i) => (i % cols) * (width + gap) + card.size.width))
    const bottom = Math.max(
      ...cards.map((card, i) => Math.floor(i / cols) * (height + gap) + card.size.height),
    )
    const ratio = right / bottom
    return Math.max(0, 0.6 - ratio, ratio - 2.4)
  }
  let best = preferred
  for (let cols = 2; cols <= Math.ceil(count / 2); cols++) {
    const delta = penalty(cols) - penalty(best)
    if (delta < 0 || (delta === 0 && Math.abs(cols - preferred) < Math.abs(best - preferred)))
      best = cols
  }
  return best
}

function hasUniformInternalFlowAxis(
  elements: Readonly<Record<string, CanvasElement>>,
  selectedIds: ReadonlySet<string>,
): boolean {
  let axisPair: string | null = null
  let count = 0
  for (const el of Object.values(elements)) {
    if (el.type !== 'connector' || !selectedIds.has(el.fromId) || !selectedIds.has(el.toId))
      continue
    const from = el.fromAnchor
    const to = el.toAnchor
    const isAxisPair =
      (from === 'bottom' && to === 'top') ||
      (from === 'top' && to === 'bottom') ||
      (from === 'right' && to === 'left') ||
      (from === 'left' && to === 'right')
    if (!isAxisPair) return false
    const key = `${from}->${to}`
    if (axisPair === null) axisPair = key
    else if (axisPair !== key) return false
    count += 1
  }
  return count >= 2
}

/** 仅起点有箭头时，实际依赖从 toId 指向 fromId。无向、双向边仍参与几何检查。 */
function directedGraph(links: readonly ConnectorElement[]) {
  const directed = directedConnectors(links)
  const outgoing = new Map<string, string[]>()
  for (const edge of directed) {
    const next = outgoing.get(edge.fromId) ?? []
    next.push(edge.toId)
    outgoing.set(edge.fromId, next)
  }
  return { directed, outgoing }
}

/** 回边只豁免主轴判定，必须能从目标沿有向路径返回来源。 */
function isRetryLoop(edge: ConnectorElement, outgoing: ReadonlyMap<string, readonly string[]>) {
  if (
    !/(?:重新|再次)(?:提交|申诉|申请|审核|审批|校验|验证|检查|上传|执行|发起)|重试|重审|返工|退回补充|回到上一步|\b(?:retry|resubmit|reapply|recheck)\b/i.test(
      edge.text ?? '',
    )
  )
    return false
  const reachable = new Set([edge.toId])
  for (const id of reachable) {
    if (id === edge.fromId) return true
    for (const next of outgoing.get(id) ?? []) reachable.add(next)
  }
  return false
}

/** 对明确要求的主轴逐边复验，避免循环拆边或同层折返改变原有流向。 */
function arrangeFlow(
  call: ToolCall,
  layout: 'layered-lr' | 'layered-tb',
  targets: CanvasElement[],
  selected: ReadonlySet<string>,
  elements: Readonly<Record<string, CanvasElement>>,
): Arrangement | ToolExecutionFailure {
  const reject = (message: string) => invalid(call, message, '/elementIds')
  if (targets.some((node) => node.sceneId)) return reject('场景内节点请用 reflow_scene 重排。')
  const all = Object.values(elements)
  const links = all.filter((edge): edge is ConnectorElement => edge.type === 'connector')
  const internal = links.filter((edge) => selected.has(edge.fromId) && selected.has(edge.toId))
  const edges = directedConnectors(internal)
  if (edges.length !== internal.length) return reject('存在方向不明确的连线，请选择单向流程。')
  const connected = new Set(edges.flatMap((edge) => [edge.fromId, edge.toId]))
  if (connected.size !== selected.size)
    return reject('请仅选择已有连线相连的节点，移除孤立标题和注释。')
  // scene 是不可见的场景句柄，实际子卡仍逐张参与避障。
  const fixed = all.filter(
    (node) => node.type !== 'connector' && node.type !== 'scene' && !selected.has(node.id),
  )
  // 场景成员和有连线的外部步骤只按真实位置避障，不作为独立标题占住整行。
  const attached = new Set(links.flatMap((edge) => [edge.fromId, edge.toId]))
  const fixedRows = fixed.filter((node) => !node.sceneId && !attached.has(node.id))
  const horizontal = layout === 'layered-lr'
  const updates = computeFlowLayoutUpdates(
    targets,
    edges,
    horizontal ? 'LR' : 'TB',
    fixedRows,
    'straight',
    SAFE,
  )
  if (!updates) return reject('安全起点与固定标题行之间留白不足，请先腾出空间。')
  const projected = { ...elements }
  const positions = new Map<string, { x: number; y: number }>()
  for (const { elementId, patch } of updates) {
    const node = { ...elements[elementId]!, ...patch }
    projected[elementId] = node
    positions.set(elementId, patch.position)
  }
  for (const { id } of targets) {
    if (fixed.some((other) => overlaps(projected[id]!, other)))
      return reject('重排会覆盖未选内容，请先留出空间。')
  }
  const center = ({ position, size }: CanvasElement) => {
    return horizontal ? position.x + size.width / 2 : position.y + size.height / 2
  }
  if (edges.some((edge) => center(projected[edge.fromId]!) >= center(projected[edge.toId]!)))
    return reject('选定节点含回路，请只整理无环的主线与分支。')
  // 外部端点保持原位，不能为了整理选区把跨界依赖翻转。
  const { directed, outgoing } = directedGraph(links)
  for (const edge of directed) {
    if (selected.has(edge.fromId) === selected.has(edge.toId)) continue
    const from = elements[edge.fromId]
    const to = elements[edge.toId]
    if (!from || !to) return reject('跨选区连线端点缺失，请核对 ' + edge.id)
    const before = center(to) - center(from)
    const after = center(projected[to.id]!) - center(projected[from.id]!)
    if (before < 0 ? after < 0 : after > 0) continue
    if (after < 0 && isRetryLoop(edge, outgoing)) continue
    return reject('重排会改变跨选区依赖方向，请一并选择关联节点并核对 ' + edge.id)
  }
  const connectorUpdates = computeConnectorAnchorUpdates(
    projected,
    selected,
    horizontal ? 'LR' : 'TB',
  )
  for (const { elementId, patch } of connectorUpdates) {
    const existing = projected[elementId]
    if (existing !== undefined) {
      projected[elementId] = { ...existing, ...patch } as CanvasElement
    }
  }
  const conflict = flowConnectorConflict(projected, selected)
  if (conflict) return reject('重排后连线或标签与卡片冲突，请核对 ' + conflict.id)
  return {
    targets: targets.filter((n) => positions.has(n.id)),
    positions,
    connectorUpdates,
    layout,
  }
}

function arrange(call: ToolCall, ctx: ToolExecutionContext): Arrangement | ToolExecutionFailure {
  const rawIds = call.input.elementIds
  if (!Array.isArray(rawIds) || rawIds.length < 2 || rawIds.length > MAX_ELEMENTS) {
    return invalid(call, `elementIds 必须是 2-${MAX_ELEMENTS} 项数组`, '/elementIds')
  }
  const layout = LAYOUTS.find((mode) => mode === call.input.layout)
  if (!layout) return invalid(call, 'layout 必须是 ' + LAYOUTS.join(' / '), '/layout')
  const layered = layout === 'layered-lr' || layout === 'layered-tb'
  if (layered && (call.input.columns !== undefined || call.input.gap !== undefined))
    return invalid(call, '分层间距按节点尺寸计算，请省略 columns 和 gap。', '/layout')
  const rawGap = call.input.gap
  const gap = rawGap === undefined ? DEFAULT_GAP : typeof rawGap === 'number' ? rawGap : NaN
  if (!Number.isFinite(gap) || gap < 8 || gap > MAX_GAP) {
    return invalid(call, `gap 必须是 8-${MAX_GAP} 的数值`, '/gap')
  }
  const document = ctx.store.getDocument()
  const seen = new Set<string>()
  const targets: CanvasElement[] = []
  for (let index = 0; index < rawIds.length; index += 1) {
    const id = rawIds[index]
    if (typeof id !== 'string' || id === '') {
      return invalid(call, `elementIds/${index} 必须是非空字符串`, `/elementIds/${index}`)
    }
    if (seen.has(id)) return invalid(call, `elementIds/${index} 重复`, `/elementIds/${index}`)
    seen.add(id)
    const element = document.elements[id]
    if (element === undefined) {
      return invalid(call, `元素 '${id}' 不存在`, `/elementIds/${index}`)
    }
    if (element.type === 'connector' || element.type === 'scene') {
      return invalid(
        call,
        `元素 '${id}' 是 ${element.type},不能参与自动整理`,
        `/elementIds/${index}`,
      )
    }
    targets.push(element)
  }
  if (layered) return arrangeFlow(call, layout, targets, seen, document.elements)
  targets.sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x)

  const cellWidth = Math.max(...targets.map((element) => element.size.width))
  const cellHeight = Math.max(...targets.map((element) => element.size.height))
  const columnsInput = call.input.columns
  const flowGrid =
    layout === 'grid' &&
    columnsInput === undefined &&
    targets.length >= 5 &&
    Object.values(document.elements).some(
      (n) => n.type === 'connector' && seen.has(n.fromId) && seen.has(n.toId),
    )
  let columns: number
  if (layout === 'row') columns = targets.length
  else if (layout === 'column') columns = 1
  else if (columnsInput !== undefined)
    columns = typeof columnsInput === 'number' ? columnsInput : NaN
  else {
    columns = flowGrid
      ? flowColumns(targets, cellWidth, cellHeight, gap)
      : Math.ceil(Math.sqrt(targets.length))
  }
  if (!Number.isInteger(columns) || columns < 1 || columns > targets.length) {
    return invalid(call, 'columns 必须是 1 到元素数量的整数', '/columns')
  }

  const rowCount = Math.ceil(targets.length / columns)
  const availableWidth = SAFE.right - SAFE.left
  const availableHeight = SAFE.bottom - SAFE.top
  // 画布支持随内容自动扩张：超出默认 1200×800 时保持设定间距自然向外延展，不再报错拒绝
  const effectiveGapX = columns === 1 ? 0 : gap
  const effectiveGapY = rowCount === 1 ? 0 : gap
  const totalWidth = cellWidth * columns + effectiveGapX * (columns - 1)
  const totalHeight = cellHeight * rowCount + effectiveGapY * (rowCount - 1)
  const startX =
    totalWidth <= availableWidth ? SAFE.left + (availableWidth - totalWidth) / 2 : SAFE.left
  const startY =
    totalHeight <= availableHeight ? SAFE.top + (availableHeight - totalHeight) / 2 : SAFE.top

  const positions = new Map<string, { x: number; y: number }>()
  targets.forEach((element, index) => {
    const column = index % columns
    const row = Math.floor(index / columns)
    positions.set(element.id, {
      x: Math.round(startX + column * (cellWidth + effectiveGapX)),
      y: Math.round(startY + row * (cellHeight + effectiveGapY)),
    })
  })
  const adaptiveGrid = layout === 'grid' && columnsInput === undefined
  if (adaptiveGrid) {
    keepGridInFrames(Object.values(document.elements), targets, positions, gap, gap)
  }
  // 受限提及由注册表先核对权限，再校验位置。其余整理也要按最终落点保护未选内容。
  if (!ctx.mentionScope?.restricted) {
    const fixed = Object.values(document.elements).filter(
      (node) => node.type !== 'connector' && node.type !== 'scene' && !seen.has(node.id),
    )
    for (const node of targets) {
      const next = { position: positions.get(node.id)!, size: node.size }
      if (fixed.some((other) => !overlaps(node, other) && overlaps(next, other))) {
        return invalid(call, '重排会覆盖未选内容，请先留出空间。', '/elementIds')
      }
    }
  }
  const projected: Record<string, CanvasElement> = { ...document.elements }
  for (const node of targets) {
    const nextPosition = positions.get(node.id)
    if (nextPosition !== undefined) {
      projected[node.id] = { ...node, position: nextPosition }
    }
  }
  const preserveUniformFlow = flowGrid && hasUniformInternalFlowAxis(document.elements, seen)
  const connectorUpdates = computeConnectorAnchorUpdates(projected, seen).filter((update) => {
    if (!preserveUniformFlow) return true
    const edge = projected[update.elementId]
    return !(edge?.type === 'connector' && seen.has(edge.fromId) && seen.has(edge.toId))
  })
  if (adaptiveGrid) {
    // 未移动的分区不应被标为 AI 改动。预览与写入使用同一份实际目标。
    const moved = targets.filter(({ id, position }) => {
      const next = positions.get(id)!
      return next.x !== position.x || next.y !== position.y
    })
    return { targets: moved, positions, connectorUpdates, layout }
  }
  return { targets, positions, connectorUpdates, layout }
}

function transactionFor(ctx: ToolExecutionContext, result: Arrangement): AttributedTransaction {
  const operations: CanvasOperation[] = [
    ...result.targets.map((element) => ({
      kind: 'update' as const,
      elementId: element.id,
      patch: { position: result.positions.get(element.id) ?? element.position },
    })),
    ...result.connectorUpdates.map((update) => ({
      kind: 'update' as const,
      elementId: update.elementId,
      patch: update.patch,
    })),
  ]
  return {
    id: createId('arrange'),
    origin: 'agent',
    actorId: ctx.actorId,
    episode: ctx.episode,
    hlc: createHlc(),
    operations,
  }
}

export const arrangeElementsHandler: BuiltinToolHandler = {
  async execute(call: ToolCall, ctx: ToolExecutionContext): Promise<ToolExecutionResult> {
    const result = arrange(call, ctx)
    if ('ok' in result) return result
    if (result.targets.length === 0 && result.connectorUpdates.length === 0)
      return {
        ok: true,
        toolName: arrangeElementsTool.name,
        callId: call.callId,
        affectedIds: [],
        summary: '整理后位置未改变，已保留原位置',
      }
    const transaction = transactionFor(ctx, result)
    ctx.store.apply(transaction)
    const affectedIds = [
      ...result.targets.map((element) => element.id),
      ...result.connectorUpdates.map((update) => update.elementId),
    ]
    return {
      ok: true,
      toolName: arrangeElementsTool.name,
      callId: call.callId,
      affectedIds,
      transaction,
      summary:
        result.targets.length > 0
          ? `已按 ${result.layout} 整理 ${result.targets.length} 个元素`
          : `已按 ${result.layout} 刷新 ${result.connectorUpdates.length} 条连线锚点`,
    }
  },

  async dryRun(call: ToolCall, ctx: ToolExecutionContext): Promise<DryRunResult> {
    const result = arrange(call, ctx)
    if ('ok' in result) return { kind: 'error', error: result }
    return {
      kind: 'plan',
      plan: {
        toolName: arrangeElementsTool.name,
        callId: call.callId,
        creates: [],
        updates: [
          ...result.targets.map((element) => ({
            id: element.id,
            type: element.type,
            data: { position: result.positions.get(element.id) },
          })),
          ...result.connectorUpdates.map((update) => ({
            id: update.elementId,
            type: 'connector',
            data: update.patch,
          })),
        ],
        deletes: [],
      },
    }
  },
}
