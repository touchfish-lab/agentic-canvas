/**
 * 人机协同统一操作日志与字段级变更对比推导引擎。
 *
 * 从 CanvasStore 归因事务流按时间顺序重演文档状态,生成包含操作主体分类(人工 / AI / 远程)、
 * 可读元素标题(含已删除元素的删除前快照名称)、字段级前后值对比以及撤销标记的审计条目。
 */

import type { CanvasElement, ShapeKind } from '../shared/element'
import type { AttributedTransaction } from '../shared/transaction'
import type { AttributionKind } from './attribution'
import { LOCAL_USER_ACTOR_ID } from './interactions/userTransactions'

export type AuditActionCategory = 'create' | 'update' | 'delete' | 'mixed' | 'revert'

export interface AuditFieldDiff {
  readonly field: string
  readonly label: string
  readonly before: string
  readonly after: string
  readonly isColor?: boolean
}

export interface AuditOperationDetail {
  readonly kind: 'create' | 'update' | 'delete'
  readonly elementId: string
  readonly elementTitle: string
  readonly elementType: CanvasElement['type'] | 'unknown'
  readonly fields: readonly AuditFieldDiff[]
}

export interface AuditLogEntry {
  readonly id: string
  readonly transactionIds: readonly string[]
  readonly episode: string
  readonly actorKind: AttributionKind
  readonly actorId: string
  readonly actorDisplay: string
  readonly category: AuditActionCategory
  readonly summary: string
  readonly promptText?: string
  readonly modelName?: string
  readonly timestamp: number
  readonly reverted: boolean
  readonly isRevertAction: boolean
  readonly operations: readonly AuditOperationDetail[]
  readonly affectedIds: readonly string[]
  readonly elementLabels: Readonly<Record<string, string>>
}

export interface AuditTrailSummary {
  readonly entries: readonly AuditLogEntry[]
  readonly counts: {
    readonly total: number
    readonly user: number
    readonly agent: number
    readonly remote: number
  }
  readonly revertedEpisodes: ReadonlySet<string>
}

export interface DeriveAuditTrailOptions {
  readonly transactions: readonly AttributedTransaction[]
  readonly currentElements: Readonly<Record<string, CanvasElement>>
  readonly localActorIds?: string | ReadonlySet<string>
  readonly localUserName?: string
  readonly episodePrompts?: Readonly<Record<string, string>>
  readonly episodeModels?: Readonly<Record<string, string>>
  readonly peerNames?: Readonly<Record<string, string>>
}

const SHAPE_LABELS: Record<ShapeKind, string> = {
  rectangle: '矩形',
  circle: '椭圆',
  diamond: '菱形',
  triangle: '三角形',
  hexagon: '六边形',
  star: '星形',
}

const FOLD_WINDOW_MS = 800

function toLocalSet(localActorIds?: string | ReadonlySet<string>): ReadonlySet<string> {
  if (localActorIds === undefined) return new Set([LOCAL_USER_ACTOR_ID])
  if (typeof localActorIds === 'string') return new Set([LOCAL_USER_ACTOR_ID, localActorIds])
  return new Set([LOCAL_USER_ACTOR_ID, ...localActorIds])
}

function formatShortText(text: string): string {
  const normalized = text.replace(/\s+/g, ' ').trim()
  if (normalized === '') return ''
  return normalized.length > 22 ? `${normalized.slice(0, 22)}…` : normalized
}

/** 根据元素快照生成可读名称 */
export function formatElementReadableName(
  element: Partial<CanvasElement> | undefined,
  fallbackId: string,
  lookup?: ReadonlyMap<string, CanvasElement>,
): string {
  if (element === undefined) return fallbackId
  if (element.type === 'text') {
    const snippet = formatShortText(typeof element.text === 'string' ? element.text : '')
    return snippet === '' ? '空白文本' : `文本「${snippet}」`
  }
  if (element.type === 'shape') {
    const kind =
      SHAPE_LABELS[(element as { shapeKind?: ShapeKind }).shapeKind ?? 'rectangle'] ?? '图形'
    const snippet = formatShortText(typeof element.text === 'string' ? element.text : '')
    return snippet === '' ? kind : `${kind}「${snippet}」`
  }
  if (element.type === 'image') {
    const alt = formatShortText(
      typeof (element as { alt?: string }).alt === 'string' ? (element as { alt: string }).alt : '',
    )
    return alt === '' ? '图片' : `图片「${alt}」`
  }
  if (element.type === 'scene') {
    const title = formatShortText(
      typeof (element as { title?: string }).title === 'string'
        ? (element as { title: string }).title
        : '',
    )
    return title === '' ? '布局场景' : `场景「${title}」`
  }
  if (element.type === 'connector') {
    const conn = element as { fromId?: string; toId?: string; text?: string }
    const label = formatShortText(typeof conn.text === 'string' ? conn.text : '')
    const fromEl = conn.fromId !== undefined ? lookup?.get(conn.fromId) : undefined
    const toEl = conn.toId !== undefined ? lookup?.get(conn.toId) : undefined
    const fromText =
      fromEl !== undefined && 'text' in fromEl && typeof fromEl.text === 'string'
        ? formatShortText(fromEl.text)
        : ''
    const toText =
      toEl !== undefined && 'text' in toEl && typeof toEl.text === 'string'
        ? formatShortText(toEl.text)
        : ''
    const span = fromText !== '' && toText !== '' ? `${fromText} → ${toText}` : ''
    if (label !== '' && span !== '') return `连线「${label}」(${span})`
    if (label !== '') return `连线「${label}」`
    if (span !== '') return `连线(${span})`
    return '连线'
  }
  return fallbackId
}

function formatPoint(value: unknown): string {
  if (value === null || typeof value !== 'object') return '—'
  const pt = value as { x?: unknown; y?: unknown }
  if (typeof pt.x !== 'number' || typeof pt.y !== 'number') return '—'
  return `(${Math.round(pt.x)}, ${Math.round(pt.y)})`
}

function formatSize(value: unknown): string {
  if (value === null || typeof value !== 'object') return '—'
  const sz = value as { width?: unknown; height?: unknown }
  if (typeof sz.width !== 'number' || typeof sz.height !== 'number') return '—'
  return `${Math.round(sz.width)}×${Math.round(sz.height)}`
}

function formatValue(value: unknown): string {
  if (value === undefined || value === null || value === '') return '空'
  if (typeof value === 'boolean') return value ? '开启' : '关闭'
  if (typeof value === 'number') return String(Math.round(value * 100) / 100)
  if (typeof value === 'string') return value
  return JSON.stringify(value)
}

function collectStyleDiffs(
  beforeStyle: Readonly<Record<string, unknown>> | undefined,
  afterStyle: Readonly<Record<string, unknown>> | undefined,
  patchStyle: Readonly<Record<string, unknown>> | undefined,
): AuditFieldDiff[] {
  if (patchStyle === undefined) return []
  const fields: Array<{ key: string; label: string; isColor?: boolean }> = [
    { key: 'fill', label: '填充色', isColor: true },
    { key: 'stroke', label: '描边色', isColor: true },
    { key: 'color', label: '文字色', isColor: true },
    { key: 'fontSize', label: '字号' },
    { key: 'textAlign', label: '水平排布' },
    { key: 'strokeWidth', label: '线宽' },
    { key: 'borderRadius', label: '圆角' },
    { key: 'strokeStyle', label: '线型' },
    { key: 'arrowStart', label: '起点箭头' },
    { key: 'arrowEnd', label: '终点箭头' },
  ]
  const diffs: AuditFieldDiff[] = []
  for (const spec of fields) {
    if (!(spec.key in patchStyle)) continue
    const prevVal = beforeStyle?.[spec.key]
    const nextVal = afterStyle?.[spec.key] ?? patchStyle[spec.key]
    if (JSON.stringify(prevVal) === JSON.stringify(nextVal)) continue
    diffs.push({
      field: `style.${spec.key}`,
      label: spec.label,
      before: formatValue(prevVal),
      after: formatValue(nextVal),
      ...(spec.isColor ? { isColor: true } : {}),
    })
  }
  return diffs
}

function computeUpdateDiffs(
  before: CanvasElement | undefined,
  after: CanvasElement | undefined,
  patch: Readonly<Record<string, unknown>>,
): AuditFieldDiff[] {
  const diffs: AuditFieldDiff[] = []
  if ('text' in patch) {
    const prevText = before && 'text' in before ? (before.text ?? '') : ''
    const nextText = after && 'text' in after ? (after.text ?? '') : String(patch.text ?? '')
    if (prevText !== nextText) {
      diffs.push({
        field: 'text',
        label: '文本',
        before: prevText === '' ? '空' : prevText,
        after: nextText === '' ? '空' : nextText,
      })
    }
  }
  if ('shapeKind' in patch) {
    const prevKind = before && before.type === 'shape' ? SHAPE_LABELS[before.shapeKind] : '—'
    const nextKind = SHAPE_LABELS[patch.shapeKind as ShapeKind] ?? String(patch.shapeKind)
    if (prevKind !== nextKind) {
      diffs.push({ field: 'shapeKind', label: '形状', before: prevKind, after: nextKind })
    }
  }
  if ('position' in patch) {
    const prevPos = formatPoint(before?.position)
    const nextPos = formatPoint(after?.position ?? patch.position)
    if (prevPos !== nextPos) {
      diffs.push({ field: 'position', label: '位置', before: prevPos, after: nextPos })
    }
  }
  if ('size' in patch) {
    const prevSize = formatSize(before?.size)
    const nextSize = formatSize(after?.size ?? patch.size)
    if (prevSize !== nextSize) {
      diffs.push({ field: 'size', label: '尺寸', before: prevSize, after: nextSize })
    }
  }
  if ('fromAnchor' in patch) {
    const prevAnchor = before?.type === 'connector' ? (before.fromAnchor ?? 'auto') : '—'
    const nextAnchor = String(patch.fromAnchor ?? 'auto')
    if (prevAnchor !== nextAnchor) {
      diffs.push({ field: 'fromAnchor', label: '起点锚点', before: prevAnchor, after: nextAnchor })
    }
  }
  if ('toAnchor' in patch) {
    const prevAnchor = before?.type === 'connector' ? (before.toAnchor ?? 'auto') : '—'
    const nextAnchor = String(patch.toAnchor ?? 'auto')
    if (prevAnchor !== nextAnchor) {
      diffs.push({ field: 'toAnchor', label: '终点锚点', before: prevAnchor, after: nextAnchor })
    }
  }
  if ('style' in patch && patch.style !== null && typeof patch.style === 'object') {
    diffs.push(
      ...collectStyleDiffs(
        before?.style as Record<string, unknown> | undefined,
        after?.style as Record<string, unknown> | undefined,
        patch.style as Record<string, unknown>,
      ),
    )
  }
  return diffs
}

/** 计算仍处于有效撤销状态的原始事务 ID 与有效撤销事务映射 */
function analyzeReverts(transactions: readonly AttributedTransaction[]): {
  readonly revertedTxIds: ReadonlySet<string>
  readonly activeRevertIds: ReadonlySet<string>
} {
  const skipped = new Set<string>()
  const revertedTxIds = new Set<string>()
  const activeRevertIds = new Set<string>()

  for (let index = transactions.length - 1; index >= 0; index -= 1) {
    const tx = transactions[index]
    if (tx === undefined || skipped.has(tx.id)) continue
    if (tx.reverts !== undefined && tx.reverts.length > 0) {
      activeRevertIds.add(tx.id)
      for (const targetId of tx.reverts) {
        skipped.add(targetId)
        revertedTxIds.add(targetId)
      }
    }
  }

  return { revertedTxIds, activeRevertIds }
}

function summarizeOperations(
  tx: AttributedTransaction,
  operations: readonly AuditOperationDetail[],
): { readonly category: AuditActionCategory; readonly summary: string } {
  const isRevert = tx.reverts !== undefined && tx.reverts.length > 0
  if (isRevert) {
    const isRedo = tx.episode.startsWith('redo:')
    return {
      category: 'revert',
      summary: isRedo
        ? `重做操作（恢复 ${operations.length} 项变更）`
        : `撤回操作（回退 ${operations.length} 项变更）`,
    }
  }

  const visibleOps = operations.filter((op) => op.elementType !== 'scene')
  const targetOps = visibleOps.length > 0 ? visibleOps : operations
  const creates = targetOps.filter((op) => op.kind === 'create')
  const updates = targetOps.filter((op) => op.kind === 'update')
  const deletes = targetOps.filter((op) => op.kind === 'delete')

  if (creates.length > 0 && updates.length === 0 && deletes.length === 0) {
    return {
      category: 'create',
      summary:
        creates.length === 1
          ? `新建${creates[0]!.elementTitle}`
          : `批量创建 ${creates.length} 个元素`,
    }
  }
  if (deletes.length > 0 && creates.length === 0 && updates.length === 0) {
    return {
      category: 'delete',
      summary:
        deletes.length === 1 ? `删除${deletes[0]!.elementTitle}` : `删除 ${deletes.length} 个元素`,
    }
  }
  if (updates.length > 0 && creates.length === 0 && deletes.length === 0) {
    const allFields = new Set(updates.flatMap((op) => op.fields.map((field) => field.field)))
    if (updates.length === 1) {
      const single = updates[0]!
      if (allFields.size === 1 && allFields.has('position')) {
        return { category: 'update', summary: `移动${single.elementTitle}` }
      }
      if (allFields.size === 1 && allFields.has('size')) {
        return { category: 'update', summary: `调整${single.elementTitle}尺寸` }
      }
      if (allFields.size === 1 && allFields.has('text')) {
        return { category: 'update', summary: `修改${single.elementTitle}文本` }
      }
      return { category: 'update', summary: `修改${single.elementTitle}` }
    }
    if (allFields.size === 1 && allFields.has('position')) {
      return { category: 'update', summary: `批量移动 ${updates.length} 个元素` }
    }
    return { category: 'update', summary: `更新 ${updates.length} 个元素属性` }
  }

  const parts: string[] = []
  if (creates.length > 0) parts.push(`新建 ${creates.length}`)
  if (updates.length > 0) parts.push(`修改 ${updates.length}`)
  if (deletes.length > 0) parts.push(`删除 ${deletes.length}`)
  return {
    category: 'mixed',
    summary: parts.length > 0 ? parts.join(' · ') : '画布事务更新',
  }
}

function isPurePositionUpdateEntry(entry: AuditLogEntry): boolean {
  if (entry.actorKind !== 'user' || entry.isRevertAction || entry.reverted) return false
  if (entry.operations.length === 0) return false
  return entry.operations.every(
    (op) =>
      op.kind === 'update' &&
      op.fields.length > 0 &&
      op.fields.every((field) => field.field === 'position'),
  )
}

function sameSortedIds(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false
  const a = [...left].sort()
  const b = [...right].sort()
  return a.every((item, idx) => item === b[idx])
}

function mergeConsecutiveMoveEntries(older: AuditLogEntry, newer: AuditLogEntry): AuditLogEntry {
  const olderOpMap = new Map(older.operations.map((op) => [op.elementId, op]))
  const mergedOps: AuditOperationDetail[] = newer.operations.map((newOp) => {
    const oldOp = olderOpMap.get(newOp.elementId)
    if (oldOp === undefined) return newOp
    const mergedFields = newOp.fields.map((field) => {
      const oldField = oldOp.fields.find((item) => item.field === field.field)
      return oldField === undefined ? field : { ...field, before: oldField.before }
    })
    return { ...newOp, fields: mergedFields }
  })
  return {
    ...newer,
    transactionIds: [...older.transactionIds, ...newer.transactionIds],
    operations: mergedOps,
  }
}

/** 从 Store 事务流派生人机混合审计日志与统计 */
export function deriveAuditTrail(options: DeriveAuditTrailOptions): AuditTrailSummary {
  const {
    transactions,
    currentElements,
    localActorIds,
    localUserName = '我',
    episodePrompts,
    episodeModels,
    peerNames,
  } = options
  const localSet = toLocalSet(localActorIds)
  const { revertedTxIds } = analyzeReverts(transactions)
  const replay = new Map<string, CanvasElement>()
  const chronological: AuditLogEntry[] = []

  // 记录哪些 episode 全部事务都已被有效撤销
  const episodeTxTotal = new Map<string, number>()
  const episodeTxReverted = new Map<string, number>()
  for (const tx of transactions) {
    if (tx.reverts !== undefined && tx.reverts.length > 0) continue
    episodeTxTotal.set(tx.episode, (episodeTxTotal.get(tx.episode) ?? 0) + 1)
    if (revertedTxIds.has(tx.id)) {
      episodeTxReverted.set(tx.episode, (episodeTxReverted.get(tx.episode) ?? 0) + 1)
    }
  }
  const revertedEpisodes = new Set<string>()
  for (const [ep, total] of episodeTxTotal.entries()) {
    if (total > 0 && (episodeTxReverted.get(ep) ?? 0) === total) {
      revertedEpisodes.add(ep)
    }
  }

  for (const tx of transactions) {
    const opDetails: AuditOperationDetail[] = []
    const affectedIds: string[] = []
    const elementLabels: Record<string, string> = {}

    for (const op of tx.operations) {
      if (op.kind === 'create') {
        const element = op.element as CanvasElement
        if (typeof element?.id !== 'string') continue
        replay.set(element.id, element)
        const title = formatElementReadableName(element, element.id, replay)
        affectedIds.push(element.id)
        elementLabels[element.id] = title
        const fields: AuditFieldDiff[] = [
          { field: 'position', label: '位置', before: '—', after: formatPoint(element.position) },
          { field: 'size', label: '尺寸', before: '—', after: formatSize(element.size) },
        ]
        if ('text' in element && typeof element.text === 'string' && element.text.trim() !== '') {
          fields.unshift({ field: 'text', label: '文本', before: '—', after: element.text })
        }
        opDetails.push({
          kind: 'create',
          elementId: element.id,
          elementTitle: title,
          elementType: element.type,
          fields,
        })
      } else if (op.kind === 'update') {
        const before = replay.get(op.elementId) ?? currentElements[op.elementId]
        const patch = op.patch as Record<string, unknown>
        const nextStyle =
          patch.style !== null && typeof patch.style === 'object'
            ? { ...(before?.style ?? {}), ...(patch.style as Record<string, unknown>) }
            : before?.style
        const after: CanvasElement | undefined =
          before !== undefined
            ? ({
                ...before,
                ...patch,
                ...(nextStyle === undefined ? {} : { style: nextStyle }),
              } as CanvasElement)
            : undefined
        if (after !== undefined) {
          replay.set(op.elementId, after)
        }
        const title = formatElementReadableName(after ?? before, op.elementId, replay)
        affectedIds.push(op.elementId)
        elementLabels[op.elementId] = title
        opDetails.push({
          kind: 'update',
          elementId: op.elementId,
          elementTitle: title,
          elementType: (after ?? before)?.type ?? 'unknown',
          fields: computeUpdateDiffs(before, after, patch),
        })
      } else if (op.kind === 'delete') {
        const before = replay.get(op.elementId) ?? currentElements[op.elementId]
        const title = formatElementReadableName(before, op.elementId, replay)
        replay.delete(op.elementId)
        affectedIds.push(op.elementId)
        elementLabels[op.elementId] = title
        opDetails.push({
          kind: 'delete',
          elementId: op.elementId,
          elementTitle: title,
          elementType: before?.type ?? 'unknown',
          fields: [
            {
              field: 'removed',
              label: '状态',
              before: title,
              after: '已从画布删除',
            },
          ],
        })
      }
    }

    const actorKind: AttributionKind =
      tx.origin === 'agent' ? 'agent' : localSet.has(tx.actorId) ? 'user' : 'remote'
    const actorDisplay =
      actorKind === 'agent'
        ? 'AI Agent'
        : actorKind === 'user'
          ? localUserName
          : (peerNames?.[tx.actorId] ?? `协作者 · ${tx.actorId.slice(-4)}`)

    const { category, summary } = summarizeOperations(tx, opDetails)
    const promptText = actorKind === 'agent' ? episodePrompts?.[tx.episode] : undefined
    const modelName = actorKind === 'agent' ? episodeModels?.[tx.episode] : undefined
    const uniqueAffected = Array.from(new Set(affectedIds))

    const entry: AuditLogEntry = {
      id: tx.id,
      transactionIds: [tx.id],
      episode: tx.episode,
      actorKind,
      actorId: tx.actorId,
      actorDisplay,
      category,
      summary,
      ...(promptText === undefined ? {} : { promptText }),
      ...(modelName === undefined ? {} : { modelName }),
      timestamp: tx.hlc.physical,
      reverted: revertedTxIds.has(tx.id),
      isRevertAction: tx.reverts !== undefined && tx.reverts.length > 0,
      operations: opDetails,
      affectedIds: uniqueAffected,
      elementLabels,
    }

    const prev = chronological.at(-1)
    if (
      prev !== undefined &&
      isPurePositionUpdateEntry(prev) &&
      isPurePositionUpdateEntry(entry) &&
      prev.actorId === entry.actorId &&
      Math.abs(entry.timestamp - prev.timestamp) <= FOLD_WINDOW_MS &&
      sameSortedIds(prev.affectedIds, entry.affectedIds)
    ) {
      chronological[chronological.length - 1] = mergeConsecutiveMoveEntries(prev, entry)
    } else {
      chronological.push(entry)
    }
  }

  const counts = {
    total: chronological.length,
    user: chronological.filter((item) => item.actorKind === 'user').length,
    agent: chronological.filter((item) => item.actorKind === 'agent').length,
    remote: chronological.filter((item) => item.actorKind === 'remote').length,
  }

  return {
    entries: [...chronological].reverse(),
    counts,
    revertedEpisodes,
  }
}
