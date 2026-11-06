/**
 * ContextBuilder(M2 任务 3.1~3.3)。
 *
 * 纯函数:从 CanvasStore 快照构造摘要、选中元素、附近元素与历史摘要;
 * 不读 DOM、不调用模型。选中元素永远保留,token 预算先裁历史再裁附近。
 */

import type { CanvasElement } from '../../shared/element'
import type { CanvasStore, CanvasStoreSnapshot } from '../../shared/store'
import { renderCanvasContext, toPromptPayload } from './render'
import type { CanvasContext, CanvasSummary, ContextElement, HistorySummary } from './types'

export interface BuildContextOptions {
  readonly selectedIds?: readonly string[]
  readonly nearbyLimit?: number
  readonly historyLimit?: number
  /** 渲染后 system 文本的字符预算(含身份说明);默认 12000,选中元素不计入裁剪。 */
  readonly maxChars?: number
}

const DEFAULT_NEARBY_LIMIT = 8
const DEFAULT_HISTORY_LIMIT = 5
const DEFAULT_MAX_CHARS = 12_000

/**
 * 身份说明与 prompt 包裹的固定开销:预算必须按「真正发给 provider 的文本」计量,
 * 否则 estimatedChars 只是一个比实际请求小得多的数字。
 */
const EMPTY_CONTEXT: CanvasContext = {
  summary: { total: 0, text: 0, shape: 0, connector: 0, bounds: null },
  selected: [],
  nearby: [],
  elementIndex: [],
  history: [],
  omitted: 0,
  estimatedChars: 0,
}
const PROMPT_OVERHEAD_CHARS =
  renderCanvasContext(EMPTY_CONTEXT).length -
  JSON.stringify(toPromptPayload(EMPTY_CONTEXT), null, 2).length

function toContextElement(element: CanvasElement): ContextElement {
  return {
    id: element.id,
    type: element.type,
    ...(element.type === 'shape' ? { kind: element.shapeKind } : {}),
    ...(element.type === 'connector' ? { from: element.fromId, to: element.toId } : {}),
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

/** connector 的 position 是包围盒投影(常见为 0,0),排序与距离要用两端元素的中心。 */
function anchorCenter(
  element: CanvasElement,
  byId: ReadonlyMap<string, CanvasElement>,
): { x: number; y: number } {
  if (element.type !== 'connector') return elementCenter(element)
  const from = byId.get(element.fromId)
  const to = byId.get(element.toId)
  if (from === undefined || to === undefined) return elementCenter(element)
  const a = elementCenter(from)
  const b = elementCenter(to)
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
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
    else {
      // connector 的 position/size 只是包围盒投影,不参与画布范围
      connector += 1
      continue
    }
    minX = Math.min(minX, element.position.x)
    minY = Math.min(minY, element.position.y)
    maxX = Math.max(maxX, element.position.x + element.size.width)
    maxY = Math.max(maxY, element.position.y + element.size.height)
  }

  const placed = text + shape

  return {
    total: elements.length,
    text,
    shape,
    connector,
    bounds: placed === 0 ? null : { x: minX, y: minY, width: maxX - minX, height: maxY - minY },
  }
}

function buildHistory(
  transactions: CanvasStoreSnapshot['transactions'],
  liveElements: ReadonlyMap<string, CanvasElement>,
  limit: number,
): HistorySummary[] {
  const grouped = new Map<string, HistorySummary>()
  for (const transaction of transactions) {
    // Agent 工具变更已经由 session tool history 表达,这里只保留用户手动变更,避免重复注入。
    // 撤销/重做事务带有 reverts,是新产生的状态迁移,不应再作为“用户编辑”事实注入。
    if (transaction.origin !== 'user' || transaction.reverts !== undefined) continue
    // 事务级撤销保留原事务,文档可能已被逆向事务回滚;历史只描述当前仍成立的用户改动。
    // 历史只描述“当前仍成立的用户改动”:
    // - create 只有元素仍存在才算成立;
    // - delete 只有元素仍不存在才算成立(删除后被撤销则不能再报“已删除”);
    // - update 只有目标仍存在才算成立。
    const ids = transaction.operations
      .filter((operation) => {
        const id =
          operation.kind === 'create'
            ? ((operation.element as { id?: string }).id ?? '')
            : operation.elementId
        if (id === '') return false
        if (operation.kind === 'delete') return !liveElements.has(id)
        const element = liveElements.get(id)
        if (element === undefined) return false
        if (operation.kind === 'update') {
          // 更新后撤销:元素仍在,但 patch 已不再等于当前值,不能报告为“刚更新”
          const patch = operation.patch as Record<string, unknown>
          return Object.entries(patch).every(
            ([key, value]) =>
              JSON.stringify(element[key as keyof CanvasElement]) === JSON.stringify(value),
          )
        }
        return true
      })
      .map((operation) =>
        operation.kind === 'create'
          ? ((operation.element as { id?: string }).id ?? '')
          : operation.elementId,
      )
    if (ids.length === 0) continue
    const existing = grouped.get(transaction.episode)
    if (existing) {
      grouped.set(transaction.episode, {
        ...existing,
        operationCount: existing.operationCount + ids.length,
        elementIds: [...new Set([...existing.elementIds, ...ids])],
      })
    } else {
      grouped.set(transaction.episode, {
        episode: transaction.episode,
        origin: transaction.origin,
        actorId: transaction.actorId,
        operationCount: ids.length,
        elementIds: [...new Set(ids)],
      })
    }
  }
  return [...grouped.values()].slice(-limit)
}

function estimateChars(value: unknown): number {
  // 与 renderCanvasContext 一致地按 pretty JSON 计量:预算要能对上真实请求
  return PROMPT_OVERHEAD_CHARS + JSON.stringify(value, null, 2).length
}
export function buildCanvasContext(
  store: CanvasStore,
  options: BuildContextOptions = {},
): CanvasContext {
  const snapshot = store.getSnapshot()
  const elements = Object.values(snapshot.document.elements)
  const byId = new Map(elements.map((element) => [element.id, element]))
  const selectedIds = new Set(options.selectedIds ?? snapshot.selectedIds)
  const selected = elements.filter((element) => selectedIds.has(element.id)).map(toContextElement)

  const selectedCenters = elements
    .filter((element) => selectedIds.has(element.id))
    .map((element) => anchorCenter(element, byId))
  const allCenters = elements.map((element) => anchorCenter(element, byId))
  const reference =
    selectedCenters.length > 0
      ? {
          x: selectedCenters.reduce((sum, center) => sum + center.x, 0) / selectedCenters.length,
          y: selectedCenters.reduce((sum, center) => sum + center.y, 0) / selectedCenters.length,
        }
      : {
          x: allCenters.reduce((sum, center) => sum + center.x, 0) / Math.max(allCenters.length, 1),
          y: allCenters.reduce((sum, center) => sum + center.y, 0) / Math.max(allCenters.length, 1),
        }

  const nearbyLimit = options.nearbyLimit ?? DEFAULT_NEARBY_LIMIT
  const nearby = elements
    .filter((element) => !selectedIds.has(element.id))
    .map((element) => ({ element, center: anchorCenter(element, byId) }))
    .sort(
      (a, b) =>
        Math.hypot(a.center.x - reference.x, a.center.y - reference.y) -
        Math.hypot(b.center.x - reference.x, b.center.y - reference.y),
    )
    .slice(0, nearbyLimit)
    .map(({ element }) => toContextElement(element))

  const historyLimit = options.historyLimit ?? DEFAULT_HISTORY_LIMIT
  let history = buildHistory(snapshot.transactions, byId, historyLimit)
  const summary = buildSummary(elements)
  const maxChars = options.maxChars ?? DEFAULT_MAX_CHARS

  // 元素目录按 y/x 排列;选中元素已由 selected 完整给出,不再在目录里重复占预算
  const sortedForIndex = [...elements]
    .filter((element) => !selectedIds.has(element.id))
    .sort((left, right) => {
      if (left.position.y !== right.position.y) return left.position.y - right.position.y
      return left.position.x - right.position.x
    })
  let elementIndex = sortedForIndex.map(toContextElement)

  const visibleCount = (): number => {
    const ids = new Set<string>()
    for (const element of selected) ids.add(element.id)
    for (const element of nearby) ids.add(element.id)
    for (const element of elementIndex) ids.add(element.id)
    return ids.size
  }

  const estimate = (): number =>
    estimateChars({ summary, selected, nearby, elementIndex, history, omitted: 0 })
  let estimatedChars = estimate()
  // 裁剪顺序(从代价最低到最高):历史 → 元素目录尾部 → 附近元素
  while (estimatedChars > maxChars && history.length > 0) {
    history = history.slice(1)
    estimatedChars = estimate()
  }
  while (estimatedChars > maxChars && elementIndex.length > 0) {
    elementIndex = elementIndex.slice(0, -1)
    estimatedChars = estimate()
  }
  while (estimatedChars > maxChars && nearby.length > 0) {
    nearby.pop()
    estimatedChars = estimate()
  }

  // 预算仍不够时,显式告知模型「目录不完整」,避免它以为没列出的元素就不存在
  const omitted = elements.length - visibleCount()
  estimatedChars = estimateChars({ summary, selected, nearby, elementIndex, history, omitted })

  return { summary, selected, nearby, elementIndex, history, omitted, estimatedChars }
}
