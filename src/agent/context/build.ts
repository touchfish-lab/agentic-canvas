/**
 * ContextBuilder(M2 任务 3.1~3.3)。
 *
 * 纯函数:从 CanvasStore 快照构造摘要、选中元素、附近元素与历史摘要;
 * 不读 DOM、不调用模型。选中元素永远保留,token 预算先裁历史再裁附近。
 */

import type { CanvasElement } from '../../shared/element'
import type { CanvasStore, CanvasStoreSnapshot } from '../../shared/store'
import type { CanvasContext, CanvasSummary, ContextElement, HistorySummary } from './types'

export interface BuildContextOptions {
  readonly selectedIds?: readonly string[]
  readonly nearbyLimit?: number
  readonly historyLimit?: number
  /** 估算字符预算;默认 6000,选中元素不计入裁剪。 */
  readonly maxChars?: number
}

const DEFAULT_NEARBY_LIMIT = 8
const DEFAULT_HISTORY_LIMIT = 5
const DEFAULT_MAX_CHARS = 6000

function toContextElement(element: CanvasElement): ContextElement {
  return {
    id: element.id,
    type: element.type,
    ...(element.type === 'shape' ? { kind: element.shapeKind } : {}),
    text: element.type === 'connector' ? '' : element.text,
    position: element.position,
    size: element.size,
  }
}

function elementCenter(element: CanvasElement): { x: number; y: number } {
  return {
    x: element.position.x + element.size.width / 2,
    y: element.position.y + element.size.height / 2,
  }
}

function buildSummary(elements: readonly CanvasElement[]): CanvasSummary {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let text = 0
  let shape = 0
  let connector = 0

  for (const element of elements) {
    if (element.type === 'text') text += 1
    else if (element.type === 'shape') shape += 1
    else connector += 1
    minX = Math.min(minX, element.position.x)
    minY = Math.min(minY, element.position.y)
    maxX = Math.max(maxX, element.position.x + element.size.width)
    maxY = Math.max(maxY, element.position.y + element.size.height)
  }

  return {
    total: elements.length,
    text,
    shape,
    connector,
    bounds:
      elements.length === 0 ? null : { x: minX, y: minY, width: maxX - minX, height: maxY - minY },
  }
}

function buildHistory(
  transactions: CanvasStoreSnapshot['transactions'],
  limit: number,
): HistorySummary[] {
  const grouped = new Map<string, HistorySummary>()
  for (const transaction of transactions) {
    // Agent 工具变更已经由 session tool history 表达,这里只保留用户手动变更,避免重复注入
    if (transaction.origin !== 'user') continue
    const existing = grouped.get(transaction.episode)
    const ids = transaction.operations.map((operation) =>
      operation.kind === 'create'
        ? ((operation.element as { id?: string }).id ?? '')
        : operation.kind === 'update'
          ? operation.elementId
          : operation.elementId,
    )
    if (existing) {
      grouped.set(transaction.episode, {
        ...existing,
        operationCount: existing.operationCount + transaction.operations.length,
        elementIds: [...new Set([...existing.elementIds, ...ids])],
      })
    } else {
      grouped.set(transaction.episode, {
        episode: transaction.episode,
        origin: transaction.origin,
        actorId: transaction.actorId,
        operationCount: transaction.operations.length,
        elementIds: [...new Set(ids)],
      })
    }
  }
  return [...grouped.values()].slice(-limit)
}

function estimateChars(value: unknown): number {
  return JSON.stringify(value).length
}

export function buildCanvasContext(
  store: CanvasStore,
  options: BuildContextOptions = {},
): CanvasContext {
  const snapshot = store.getSnapshot()
  const elements = Object.values(snapshot.document.elements)
  const selectedIds = new Set(options.selectedIds ?? snapshot.selectedIds)
  const selected = elements.filter((element) => selectedIds.has(element.id)).map(toContextElement)

  const selectedCenters = elements
    .filter((element) => selectedIds.has(element.id))
    .map(elementCenter)
  const reference =
    selectedCenters.length > 0
      ? {
          x: selectedCenters.reduce((sum, center) => sum + center.x, 0) / selectedCenters.length,
          y: selectedCenters.reduce((sum, center) => sum + center.y, 0) / selectedCenters.length,
        }
      : {
          x:
            elements.reduce((sum, element) => sum + elementCenter(element).x, 0) /
            Math.max(elements.length, 1),
          y:
            elements.reduce((sum, element) => sum + elementCenter(element).y, 0) /
            Math.max(elements.length, 1),
        }

  const nearbyLimit = options.nearbyLimit ?? DEFAULT_NEARBY_LIMIT
  const nearby = elements
    .filter((element) => !selectedIds.has(element.id))
    .sort((a, b) => {
      const ac = elementCenter(a)
      const bc = elementCenter(b)
      return (
        Math.hypot(ac.x - reference.x, ac.y - reference.y) -
        Math.hypot(bc.x - reference.x, bc.y - reference.y)
      )
    })
    .slice(0, nearbyLimit)
    .map(toContextElement)

  const historyLimit = options.historyLimit ?? DEFAULT_HISTORY_LIMIT
  let history = buildHistory(snapshot.transactions, historyLimit)
  const summary = buildSummary(elements)
  const maxChars = options.maxChars ?? DEFAULT_MAX_CHARS

  // 元素目录按 y/x 排列,选中元素优先;它让模型能看到超出 nearby 范围的元素 ID
  const sortedForIndex = [...elements].sort((left, right) => {
    if (left.position.y !== right.position.y) return left.position.y - right.position.y
    return left.position.x - right.position.x
  })
  const indexById = new Map(sortedForIndex.map((element) => [element.id, element]))
  const orderedIndex = [
    ...selected
      .map((element) => indexById.get(element.id))
      .filter((element): element is NonNullable<typeof element> => element !== undefined),
    ...sortedForIndex.filter((element) => !selectedIds.has(element.id)),
  ]
  let elementIndex = orderedIndex.map(toContextElement)

  let estimatedChars = estimateChars({ summary, selected, nearby, elementIndex, history })
  while (estimatedChars > maxChars && history.length > 0) {
    history = history.slice(1)
    estimatedChars = estimateChars({ summary, selected, nearby, elementIndex, history })
  }
  while (estimatedChars > maxChars && nearby.length > 0) {
    nearby.pop()
    estimatedChars = estimateChars({ summary, selected, nearby, elementIndex, history })
  }
  while (estimatedChars > maxChars && elementIndex.length > 0) {
    elementIndex = elementIndex.slice(0, -1)
    estimatedChars = estimateChars({ summary, selected, nearby, elementIndex, history })
  }

  return { summary, selected, nearby, elementIndex, history, estimatedChars }
}
