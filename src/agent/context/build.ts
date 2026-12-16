/**
 * ContextBuilder(M2 任务 3.1~3.3)。
 *
 * 纯函数:从 CanvasStore 快照构造摘要、选中元素、附近元素与历史摘要;
 * 不读 DOM、不调用模型。选中元素永远保留,token 预算先裁历史再裁附近。
 */

import { resolveActiveTransactions } from '../../canvas/attribution'
import type { CanvasElement } from '../../shared/element'
import type { CanvasStore, CanvasStoreSnapshot } from '../../shared/store'
import { renderCanvasContext, toPromptPayload } from './render'
import type { CanvasContext, CanvasSummary, ContextElement, HistorySummary } from './types'
import { classifyTransactionRole, resolveActorLabel } from './version-summary'

export interface BuildContextOptions {
  readonly selectedIds?: readonly string[]
  /** 用户通过输入框 @ 提及明确指定的元素 ID，将作为最高优先级目标置顶注入且不裁剪 */
  readonly mentionedIds?: readonly string[]
  readonly nearbyLimit?: number
  readonly historyLimit?: number
  /** 渲染后 system 文本的字符预算(含身份说明);默认 14500,选中元素不计入裁剪。 */
  readonly maxChars?: number
  /** 本地用户 actorId 集合(含协同会话 actorId),用于区分本地用户与远程协作者 */
  readonly localActorIds?: string | ReadonlySet<string>
  /** 协作者 actorId → 显示名称映射 */
  readonly peerNames?: Readonly<Record<string, string>>
}

/**
 * Harness 实际请求构建与画布上下文光圈（#198）共用的上下文预算配置常量。
 * 统一从此处读取，确保画布上展示的 nearby 光圈与实际注入模型的 nearby 集合完全同源。
 */
export const SHARED_CONTEXT_BUDGET = {
  nearbyLimit: 8,
  historyLimit: 5,
  defaultMaxChars: 12_000,
  minMaxChars: 1_000,
  maxMaxChars: 16_000,
  contextWindowRatio: 0.125,
} as const

const DEFAULT_NEARBY_LIMIT = SHARED_CONTEXT_BUDGET.nearbyLimit
const DEFAULT_HISTORY_LIMIT = SHARED_CONTEXT_BUDGET.historyLimit
const DEFAULT_MAX_CHARS = 14_500

/**
 * 按运行时 contextWindow 解析与 Harness 同源的 `buildCanvasContext` 预算参数（#198）。
 * 不修改原有预算数值（无 contextWindow 时默认 12000 字符，否则按窗口 12.5% 夹取到 [1000, 16000]）。
 */
export function resolveCanvasContextBudget(
  contextWindow?: number,
): Required<Pick<BuildContextOptions, 'nearbyLimit' | 'historyLimit' | 'maxChars'>> {
  const maxChars =
    contextWindow === undefined
      ? SHARED_CONTEXT_BUDGET.defaultMaxChars
      : Math.min(
          SHARED_CONTEXT_BUDGET.maxMaxChars,
          Math.max(
            SHARED_CONTEXT_BUDGET.minMaxChars,
            Math.floor(contextWindow * SHARED_CONTEXT_BUDGET.contextWindowRatio),
          ),
        )
  return {
    nearbyLimit: SHARED_CONTEXT_BUDGET.nearbyLimit,
    historyLimit: SHARED_CONTEXT_BUDGET.historyLimit,
    maxChars,
  }
}

export interface ContextHaloOptions {
  /** 指令栏当前是否持有至少一个选区或手动引用 Chip；为 false 时光圈清空 */
  readonly hasChips: boolean
  readonly selectedIds?: readonly string[]
  readonly mentionedIds?: readonly string[]
  readonly contextWindow?: number
  readonly localActorIds?: string | ReadonlySet<string>
  readonly peerNames?: Readonly<Record<string, string>>
}

/**
 * 计算画布上下文光圈元素 ID 列表（#198）：
 * 与 Harness 构建路径共用 `resolveCanvasContextBudget` 并调用同一个 `buildCanvasContext`，
 * 返回其 `nearby` 元素 ID；当指令栏没有任何引用 Chip 时返回空数组（光圈消失）。
 */
export function deriveContextHaloIds(
  store: CanvasStore,
  options: ContextHaloOptions,
): readonly string[] {
  if (!options.hasChips) return []
  const budget = resolveCanvasContextBudget(options.contextWindow)
  const ctx = buildCanvasContext(store, {
    ...budget,
    ...(options.selectedIds === undefined ? {} : { selectedIds: options.selectedIds }),
    ...(options.mentionedIds === undefined ? {} : { mentionedIds: options.mentionedIds }),
    ...(options.localActorIds === undefined ? {} : { localActorIds: options.localActorIds }),
    ...(options.peerNames === undefined ? {} : { peerNames: options.peerNames }),
  })
  return ctx.nearby.map((item) => item.id)
}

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

const EMPTY_MENTIONED_CONTEXT: CanvasContext = {
  ...EMPTY_CONTEXT,
  mentioned: [
    {
      id: 'm',
      type: 'text',
      text: '',
      position: { x: 0, y: 0 },
      size: { width: 0, height: 0 },
    },
  ],
}
const PROMPT_OVERHEAD_WITH_MENTIONS_CHARS =
  renderCanvasContext(EMPTY_MENTIONED_CONTEXT).length -
  JSON.stringify(toPromptPayload(EMPTY_MENTIONED_CONTEXT), null, 2).length

function toContextElement(element: CanvasElement): ContextElement {
  return {
    id: element.id,
    type: element.type,
    ...(element.type === 'shape' ? { kind: element.shapeKind } : {}),
    ...(element.type === 'image' ? { kind: 'image' } : {}),
    ...(element.type === 'scene' ? { kind: element.template, spec: element.spec } : {}),
    ...(element.type === 'connector' ? { from: element.fromId, to: element.toId } : {}),
    text:
      element.type === 'text' || element.type === 'shape'
        ? element.text
        : element.type === 'scene'
          ? element.title
          : '',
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

/** 只在目标唯一时给出默认追加入口，避免多张时序图之间误选。 */
export function sequenceTarget(elements: readonly CanvasElement[]): CanvasSummary['sequence'] {
  const scenes = elements.filter((el) => el.type === 'scene' && el.template === 'sequence')
  const scene = scenes[0]
  if (scenes.length !== 1 || scene.type !== 'scene') return undefined
  const { participants, messages } = scene.spec
  if (
    !Array.isArray(participants) ||
    !participants.every((name) => typeof name === 'string') ||
    !Array.isArray(messages)
  )
    return undefined
  return { sceneId: scene.id, participants, messageCount: messages.length }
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
    if (element.type === 'scene') continue
    if (element.type === 'text') text += 1
    else if (element.type === 'shape' || element.type === 'image') shape += 1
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
  const sequence = sequenceTarget(elements)

  return {
    ...(sequence ? { sequence } : {}),
    total: elements.length,
    text,
    shape,
    connector,
    bounds: placed === 0 ? null : { x: minX, y: minY, width: maxX - minX, height: maxY - minY },
  }
}

function labelFromRecord(
  record: Readonly<Record<string, unknown>> | undefined,
  fallbackId: string,
): string {
  if (record === undefined) return fallbackId
  if (typeof record.text === 'string' && record.text.trim() !== '')
    return record.text.trim().slice(0, 24)
  if (typeof record.title === 'string' && record.title.trim() !== '')
    return record.title.trim().slice(0, 24)
  if (typeof record.alt === 'string' && record.alt.trim() !== '')
    return record.alt.trim().slice(0, 24)
  return fallbackId
}

function buildHistory(
  transactions: CanvasStoreSnapshot['transactions'],
  liveElements: ReadonlyMap<string, CanvasElement>,
  limit: number,
  options: Pick<BuildContextOptions, 'localActorIds' | 'peerNames'> = {},
): HistorySummary[] {
  const grouped = new Map<string, HistorySummary>()
  const activeTransactions = resolveActiveTransactions(transactions)
  const knownLabels = new Map<string, string>()

  // 同一元素同一字段只保留最后一笔仍成立的 update。
  // 连续拖动/连续改文字时,中间态不再作为独立历史注入;也避免“撤销后又被另一笔事务改成同值”复活旧 episode。
  const latestUpdate = new Map<string, number>()
  activeTransactions.forEach((transaction, index) => {
    for (const op of transaction.operations) {
      if (op.kind === 'create') {
        const record = op.element as Record<string, unknown>
        if (typeof record.id === 'string') {
          knownLabels.set(record.id, labelFromRecord(record, record.id))
        }
      } else if (op.kind === 'update') {
        const patch = op.patch as Record<string, unknown>
        if (typeof patch.text === 'string' && patch.text.trim() !== '') {
          knownLabels.set(op.elementId, patch.text.trim().slice(0, 24))
        } else if (typeof patch.title === 'string' && patch.title.trim() !== '') {
          knownLabels.set(op.elementId, patch.title.trim().slice(0, 24))
        }
      }
    }
    if (transaction.origin !== 'user' || transaction.reverts !== undefined) return
    for (const operation of transaction.operations) {
      if (operation.kind !== 'update') continue
      for (const key of Object.keys(operation.patch)) {
        latestUpdate.set(`${operation.elementId}:${key}`, index)
      }
    }
  })

  activeTransactions.forEach((transaction, transactionIndex) => {
    // Agent 工具变更已经由 session tool history 表达,这里只保留用户手动变更,避免重复注入。
    // 撤销/重做事务带有 reverts,是新产生的状态迁移,不应再作为“用户编辑”事实注入。
    if (transaction.origin !== 'user' || transaction.reverts !== undefined) return

    const ids: string[] = []
    const actions: string[] = []
    for (const operation of transaction.operations) {
      const id =
        operation.kind === 'create'
          ? ((operation.element as { id?: string }).id ?? '')
          : operation.elementId
      if (id === '') continue
      if (operation.kind === 'delete') {
        // 删除后被撤销则不能再报“已删除”
        if (!liveElements.has(id)) {
          ids.push(id)
          actions.push(`删除「${knownLabels.get(id) ?? id}」`)
        }
        continue
      }
      const element = liveElements.get(id)
      if (element === undefined) continue
      if (operation.kind === 'update') {
        const patch = operation.patch as Record<string, unknown>
        // 只有 patch 仍等于当前值,且是同一字段最后一笔 update 才算成立。
        // 连续更新同一字段会被合并为最后一笔,这是有意为之。
        const stillCurrent = Object.entries(patch).every(
          ([key, value]) =>
            latestUpdate.get(`${id}:${key}`) === transactionIndex &&
            JSON.stringify(element[key as keyof CanvasElement]) === JSON.stringify(value),
        )
        if (!stillCurrent) continue
        actions.push(
          `修改「${labelFromRecord(element as unknown as Record<string, unknown>, id)}」`,
        )
      } else {
        actions.push(
          `新建「${labelFromRecord(element as unknown as Record<string, unknown>, id)}」`,
        )
      }
      ids.push(id)
    }
    if (ids.length === 0) return

    const role = classifyTransactionRole(transaction, options.localActorIds)
    const actorRole = role === 'remote-user' ? 'remote-user' : 'local-user'
    const actorLabel = resolveActorLabel(actorRole, transaction.actorId, options.peerNames)

    const existing = grouped.get(transaction.episode)
    if (existing) {
      const mergedActions = [...new Set([...(existing.actions ?? []), ...actions])].slice(0, 4)
      grouped.set(transaction.episode, {
        ...existing,
        operationCount: existing.operationCount + ids.length,
        elementIds: [...new Set([...existing.elementIds, ...ids])],
        actions: mergedActions,
      })
    } else {
      grouped.set(transaction.episode, {
        episode: transaction.episode,
        origin: transaction.origin,
        actorId: transaction.actorId,
        actorRole,
        actorLabel,
        operationCount: ids.length,
        elementIds: [...new Set(ids)],
        actions: [...new Set(actions)].slice(0, 4),
      })
    }
  })
  return [...grouped.values()].slice(-limit)
}

function estimateChars(value: unknown, hasMentions: boolean): number {
  // 与 renderCanvasContext 一致地按 pretty JSON 计量:预算要能对上真实请求
  const overhead = hasMentions ? PROMPT_OVERHEAD_WITH_MENTIONS_CHARS : PROMPT_OVERHEAD_CHARS
  return overhead + JSON.stringify(value, null, 2).length
}
export function buildCanvasContext(
  store: CanvasStore,
  options: BuildContextOptions = {},
): CanvasContext {
  const snapshot = store.getSnapshot()
  const elements = Object.values(snapshot.document.elements)
  const byId = new Map(elements.map((element) => [element.id, element]))
  const selectedIds = new Set(options.selectedIds ?? snapshot.selectedIds)
  const mentionedIds = new Set(options.mentionedIds ?? [])
  const pinnedIds = new Set<string>([...selectedIds, ...mentionedIds])
  const selected = elements.filter((element) => selectedIds.has(element.id)).map(toContextElement)
  const mentioned = elements.filter((element) => mentionedIds.has(element.id)).map(toContextElement)

  const pinnedCenters = elements
    .filter((element) => pinnedIds.has(element.id))
    .map((element) => anchorCenter(element, byId))
  const allCenters = elements.map((element) => anchorCenter(element, byId))
  const reference =
    pinnedCenters.length > 0
      ? {
          x: pinnedCenters.reduce((sum, center) => sum + center.x, 0) / pinnedCenters.length,
          y: pinnedCenters.reduce((sum, center) => sum + center.y, 0) / pinnedCenters.length,
        }
      : {
          x: allCenters.reduce((sum, center) => sum + center.x, 0) / Math.max(allCenters.length, 1),
          y: allCenters.reduce((sum, center) => sum + center.y, 0) / Math.max(allCenters.length, 1),
        }

  const nearbyLimit = options.nearbyLimit ?? DEFAULT_NEARBY_LIMIT
  const nearby = elements
    .filter((element) => !pinnedIds.has(element.id))
    .map((element) => ({ element, center: anchorCenter(element, byId) }))
    .sort(
      (a, b) =>
        Math.hypot(a.center.x - reference.x, a.center.y - reference.y) -
        Math.hypot(b.center.x - reference.x, b.center.y - reference.y),
    )
    .slice(0, nearbyLimit)
    .map(({ element }) => toContextElement(element))

  const historyLimit = options.historyLimit ?? DEFAULT_HISTORY_LIMIT
  let history = buildHistory(snapshot.transactions, byId, historyLimit, {
    localActorIds: options.localActorIds,
    peerNames: options.peerNames,
  })
  const summary = buildSummary(elements)
  const maxChars = options.maxChars ?? DEFAULT_MAX_CHARS

  // 元素目录按 y/x 排列;选中与 @ 提及元素已完整给出,不再在目录里重复占预算
  const sortedForIndex = [...elements]
    .filter((element) => !pinnedIds.has(element.id))
    .sort((left, right) => {
      if (left.position.y !== right.position.y) return left.position.y - right.position.y
      return left.position.x - right.position.x
    })
  let elementIndex = sortedForIndex.map(toContextElement)

  const visibleCount = (): number => {
    const ids = new Set<string>()
    for (const element of selected) ids.add(element.id)
    for (const element of mentioned) ids.add(element.id)
    for (const element of nearby) ids.add(element.id)
    for (const element of elementIndex) ids.add(element.id)
    return ids.size
  }

  const payloadOf = (omittedCount: number) => ({
    summary,
    selected,
    ...(mentioned.length > 0 ? { mentioned } : {}),
    nearby,
    elementIndex,
    history,
    omitted: omittedCount,
  })

  const hasMentions = mentioned.length > 0
  const estimate = (): number => estimateChars(payloadOf(0), hasMentions)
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
  estimatedChars = estimateChars(payloadOf(omitted), hasMentions)

  return {
    summary,
    selected,
    ...(mentioned.length > 0 ? { mentioned } : {}),
    nearby,
    elementIndex,
    history,
    omitted,
    estimatedChars,
  }
}
