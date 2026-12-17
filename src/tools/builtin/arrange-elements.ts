/** arrange_elements:把指定元素整理成网格/行/列,一条事务只改位置。 */

import { keepGridInFrames } from '../../canvas/layout/partitionGrid'
import { createHlc } from '../../shared/transaction'
import { createId } from '../../shared/id'
import type { CanvasElement } from '../../shared/element'
import type { AttributedTransaction, CanvasOperation } from '../transaction'
import type {
  DryRunResult,
  ToolCall,
  ToolDefinition,
  ToolExecutionFailure,
  ToolExecutionResult,
} from '../protocol'
import type { BuiltinToolHandler, ToolExecutionContext } from '../registry'

type ArrangeLayout = 'grid' | 'row' | 'column'
const SAFE = { left: 64, top: 96, right: 1136, bottom: 736 }
const DEFAULT_GAP = 28
const MAX_GAP = 120

export const arrangeElementsTool: ToolDefinition = {
  name: 'arrange_elements',
  description:
    '把指定元素整理成网格/行/列,只移动位置、不改内容与尺寸。' +
    '适合用户说“排整齐/整理选中元素/对齐/排成一行”;需要结构化图请用 create_scene,不要用本工具拼布局。',
  inputSchema: {
    type: 'object',
    properties: {
      elementIds: {
        type: 'array',
        description: '要整理的真实元素 ID，先去重，2-50 个;不能包含 connector/scene',
        items: { type: 'string' },
      },
      layout: { type: 'string', enum: ['grid', 'row', 'column'], description: '排列方式' },
      columns: { type: 'number', description: 'grid 列数,可选' },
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

function arrange(call: ToolCall, ctx: ToolExecutionContext): Arrangement | ToolExecutionFailure {
  const rawIds = call.input.elementIds
  if (!Array.isArray(rawIds) || rawIds.length < 2 || rawIds.length > 50) {
    return invalid(call, 'elementIds 必须是 2-50 项数组', '/elementIds')
  }
  const layout = call.input.layout
  if (layout !== 'grid' && layout !== 'row' && layout !== 'column') {
    return invalid(call, 'layout 必须是 grid / row / column', '/layout')
  }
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
  targets.sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x)

  const cellWidth = Math.max(...targets.map((element) => element.size.width))
  const cellHeight = Math.max(...targets.map((element) => element.size.height))
  const columnsInput = call.input.columns
  let columns: number
  if (layout === 'row') columns = targets.length
  else if (layout === 'column') columns = 1
  else if (columnsInput !== undefined)
    columns = typeof columnsInput === 'number' ? columnsInput : NaN
  else {
    const flowGrid =
      targets.length >= 5 &&
      Object.values(document.elements).some(
        (n) => n.type === 'connector' && seen.has(n.fromId) && seen.has(n.toId),
      )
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
  if (layout === 'grid' && columnsInput === undefined) {
    keepGridInFrames(Object.values(document.elements), targets, positions, gap, gap)
    // 未移动的分区不应被标为 AI 改动。预览与写入使用同一份实际目标。
    const moved = targets.filter(({ id, position }) => {
      const next = positions.get(id)!
      return next.x !== position.x || next.y !== position.y
    })
    return { targets: moved, positions, layout }
  }
  return { targets, positions, layout }
}

function transactionFor(ctx: ToolExecutionContext, result: Arrangement): AttributedTransaction {
  const operations: CanvasOperation[] = result.targets.map((element) => ({
    kind: 'update',
    elementId: element.id,
    patch: { position: result.positions.get(element.id) ?? element.position },
  }))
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
    if (result.targets.length === 0)
      return {
        ok: true,
        toolName: arrangeElementsTool.name,
        callId: call.callId,
        affectedIds: [],
        summary: '网格整理未移动任何元素，已保留原位置',
      }
    const transaction = transactionFor(ctx, result)
    ctx.store.apply(transaction)
    return {
      ok: true,
      toolName: arrangeElementsTool.name,
      callId: call.callId,
      affectedIds: result.targets.map((element) => element.id),
      transaction,
      summary: `已按 ${result.layout} 整理 ${result.targets.length} 个元素`,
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
        updates: result.targets.map((element) => ({
          id: element.id,
          type: element.type,
          data: { position: result.positions.get(element.id) },
        })),
        deletes: [],
      },
    }
  },
}
