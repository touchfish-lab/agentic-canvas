/**
 * 多人协同归因解释与版本总结引擎(B2 · 组 3 挑战项)。
 *
 * 纯函数:基于 resolveActiveTransactions 过滤已撤销事务并按时间正序重演,
 * 还原被删除元素在删除前的可读名称,区分本地用户、远程协作者与 AI Agent 三方贡献,
 * 并保证返回的 liveAffectedIds 仅包含当前画布存活的元素 ID。
 */

import { resolveActiveTransactions } from '../../canvas/attribution'
import { LOCAL_USER_ACTOR_ID } from '../../canvas/interactions/userTransactions'
import type { CanvasElement } from '../../shared/element'
import type { CanvasStoreSnapshot } from '../../shared/store'
import type { AttributedTransaction } from '../../shared/transaction'

export type VersionActorRole = 'local-user' | 'remote-user' | 'agent'

export type VersionSummaryFocus = 'all' | 'who-changed-what' | 'version-summary' | 'report-copy'

export interface BuildVersionSummaryOptions {
  readonly localActorIds?: string | ReadonlySet<string>
  readonly peerNames?: Readonly<Record<string, string>>
  readonly limitEpisodes?: number
  readonly focus?: VersionSummaryFocus
}

export interface VersionEpisodeChange {
  readonly action: 'create' | 'update' | 'delete'
  readonly elementId: string
  readonly elementType: string
  readonly label: string
  readonly detail: string
  readonly isLive: boolean
}

export interface VersionEpisodeSummary {
  readonly episode: string
  readonly actorRole: VersionActorRole
  readonly actorId: string
  readonly actorLabel: string
  readonly transactionCount: number
  readonly timestampMs: number
  readonly changes: readonly VersionEpisodeChange[]
  readonly liveElementIds: readonly string[]
  readonly summary: string
}

export interface VersionContributorSummary {
  readonly actorRole: VersionActorRole
  readonly actorId: string
  readonly actorLabel: string
  readonly episodeCount: number
  readonly createCount: number
  readonly updateCount: number
  readonly deleteCount: number
  readonly summary: string
}

export interface CanvasVersionSummary {
  readonly focus: VersionSummaryFocus
  readonly totalTransactions: number
  readonly activeTransactionCount: number
  readonly revertedTransactionCount: number
  readonly revertedEpisodeCount: number
  readonly activeEpisodeCount: number
  readonly liveElementCount: number
  readonly liveAttributionCounts: Readonly<Record<VersionActorRole, number>>
  readonly contributors: readonly VersionContributorSummary[]
  readonly episodes: readonly VersionEpisodeSummary[]
  readonly liveAffectedIds: readonly string[]
  readonly reportText: string
}

const DEFAULT_LIMIT_EPISODES = 20

const ELEMENT_TYPE_LABEL: Readonly<Record<string, string>> = {
  text: '文本',
  shape: '图形',
  image: '图片',
  connector: '连线',
  scene: '场景',
}

function toLocalActorSet(localActorIds?: string | ReadonlySet<string>): ReadonlySet<string> {
  if (localActorIds === undefined) return new Set([LOCAL_USER_ACTOR_ID])
  if (typeof localActorIds === 'string') return new Set([LOCAL_USER_ACTOR_ID, localActorIds])
  return new Set([LOCAL_USER_ACTOR_ID, ...localActorIds])
}

export function classifyTransactionRole(
  transaction: Pick<AttributedTransaction, 'origin' | 'actorId'>,
  localActorIds?: string | ReadonlySet<string>,
): VersionActorRole {
  if (transaction.origin === 'agent') return 'agent'
  return toLocalActorSet(localActorIds).has(transaction.actorId) ? 'local-user' : 'remote-user'
}

export function resolveActorLabel(
  role: VersionActorRole,
  actorId: string,
  peerNames?: Readonly<Record<string, string>>,
): string {
  const customName = peerNames?.[actorId]?.trim()
  if (customName !== undefined && customName !== '') return customName
  if (role === 'local-user') return '本地用户'
  if (role === 'agent') return 'AI Agent'
  return `远程协作者(${actorId})`
}

function extractElementLabel(
  record: Readonly<Record<string, unknown>> | undefined,
  fallbackId: string,
): string {
  if (record === undefined) return fallbackId
  if (typeof record.text === 'string' && record.text.trim() !== '') {
    return record.text.trim().slice(0, 32)
  }
  if (typeof record.title === 'string' && record.title.trim() !== '') {
    return record.title.trim().slice(0, 32)
  }
  if (typeof record.alt === 'string' && record.alt.trim() !== '') {
    return record.alt.trim().slice(0, 32)
  }
  if (typeof record.template === 'string' && record.template.trim() !== '') {
    return record.template.trim()
  }
  return fallbackId
}

function typeNameOf(type: unknown): string {
  if (typeof type !== 'string') return '元素'
  return ELEMENT_TYPE_LABEL[type] ?? type
}

function toElementRecord(element: CanvasElement | undefined): Record<string, unknown> | undefined {
  if (element === undefined) return undefined
  return { ...element }
}

function describeUpdate(
  prev: Readonly<Record<string, unknown>> | undefined,
  patch: Readonly<Record<string, unknown>>,
  label: string,
): string {
  const parts: string[] = []
  if (typeof patch.text === 'string' && patch.text !== prev?.text) {
    const before =
      typeof prev?.text === 'string' && prev.text.trim() !== '' ? prev.text.trim().slice(0, 20) : ''
    const after = patch.text.trim().slice(0, 20)
    parts.push(before === '' ? `填写文本「${after}」` : `将「${before}」改写为「${after}」`)
  }
  if (typeof patch.title === 'string' && patch.title !== prev?.title) {
    const after = patch.title.trim().slice(0, 20)
    parts.push(`更新标题为「${after}」`)
  }
  if (patch.spec !== undefined) parts.push('更新结构化场景内容')
  if (patch.position !== undefined) parts.push('调整位置')
  if (patch.size !== undefined) parts.push('调整尺寸')
  if (patch.style !== undefined) parts.push('调整样式')
  if (parts.length === 0) parts.push('更新属性')
  return `修改「${label}」(${parts.join('、')})`
}

function formatEpisodeSummary(
  actorLabel: string,
  changes: readonly VersionEpisodeChange[],
): string {
  const creates = changes.filter((item) => item.action === 'create')
  const updates = changes.filter((item) => item.action === 'update')
  const deletes = changes.filter((item) => item.action === 'delete')
  const segments: string[] = []
  if (creates.length > 0) {
    const names = creates
      .slice(0, 3)
      .map((item) => `「${item.label}」`)
      .join('、')
    segments.push(
      creates.length <= 3
        ? `新建 ${creates.length} 个元素(${names})`
        : `新建 ${creates.length} 个元素(${names} 等)`,
    )
  }
  if (updates.length > 0) {
    const first = updates[0]!
    segments.push(
      updates.length === 1
        ? first.detail
        : `修改 ${updates.length} 处内容(${updates
            .slice(0, 2)
            .map((item) => `「${item.label}」`)
            .join('、')}${updates.length > 2 ? ' 等' : ''})`,
    )
  }
  if (deletes.length > 0) {
    const names = deletes
      .slice(0, 3)
      .map((item) => `「${item.label}」`)
      .join('、')
    segments.push(`删除 ${deletes.length} 个元素(${names})`)
  }
  return `${actorLabel}: ${segments.join('；')}`
}

function computeLiveAttributionCounts(
  activeTransactions: readonly AttributedTransaction[],
  liveElements: Readonly<Record<string, CanvasElement>>,
  localActorIds?: string | ReadonlySet<string>,
): Readonly<Record<VersionActorRole, number>> {
  const roleByElement = new Map<string, VersionActorRole>()
  for (const tx of activeTransactions) {
    const role = classifyTransactionRole(tx, localActorIds)
    for (const op of tx.operations) {
      if (op.kind === 'create') {
        const id = (op.element as { id?: unknown }).id
        if (typeof id === 'string') roleByElement.set(id, role)
      } else if (op.kind === 'update') {
        roleByElement.set(op.elementId, role)
      } else {
        roleByElement.delete(op.elementId)
      }
    }
  }
  let localUser = 0
  let remoteUser = 0
  let agent = 0
  for (const elementId of Object.keys(liveElements)) {
    const role = roleByElement.get(elementId) ?? 'local-user'
    if (role === 'agent') agent += 1
    else if (role === 'remote-user') remoteUser += 1
    else localUser += 1
  }
  return { 'local-user': localUser, 'remote-user': remoteUser, agent }
}

function buildReportText(
  focus: VersionSummaryFocus,
  snapshot: CanvasStoreSnapshot,
  stats: {
    readonly activeEpisodeCount: number
    readonly revertedEpisodeCount: number
    readonly liveAttributionCounts: Readonly<Record<VersionActorRole, number>>
    readonly contributors: readonly VersionContributorSummary[]
    readonly episodes: readonly VersionEpisodeSummary[]
  },
): string {
  const liveCount = Object.keys(snapshot.document.elements).length
  if (stats.activeEpisodeCount === 0) {
    return `当前画布「${snapshot.document.title}」共有 ${liveCount} 个存活元素,暂无有效的历史编辑事务(已撤销轮次: ${stats.revertedEpisodeCount})。`
  }

  const contributorLines = stats.contributors.map((item) => `- ${item.summary}`)
  const episodeLines = stats.episodes.map((item, idx) => `${idx + 1}. ${item.summary}`)
  const attr = stats.liveAttributionCounts

  if (focus === 'who-changed-what') {
    return [
      `【协作者与 AI 变更归因】共 ${stats.activeEpisodeCount} 轮有效编辑(已排除 ${stats.revertedEpisodeCount} 轮已撤销操作):`,
      '各参与方贡献:',
      ...contributorLines,
      '按轮次明细:',
      ...episodeLines,
    ].join('\n')
  }

  if (focus === 'version-summary') {
    return [
      `【版本演进摘要】画布「${snapshot.document.title}」当前存活 ${liveCount} 个元素(本地用户 ${attr['local-user']} / 远程协作者 ${attr['remote-user']} / AI Agent ${attr.agent}),有效编辑 ${stats.activeEpisodeCount} 轮,已撤销 ${stats.revertedEpisodeCount} 轮:`,
      ...episodeLines,
    ].join('\n')
  }

  const totalCreates = stats.contributors.reduce((sum, item) => sum + item.createCount, 0)
  const totalUpdates = stats.contributors.reduce((sum, item) => sum + item.updateCount, 0)
  const totalDeletes = stats.contributors.reduce((sum, item) => sum + item.deleteCount, 0)
  const headline = `画布「${snapshot.document.title}」累计完成 ${stats.activeEpisodeCount} 轮有效协作编辑(新建 ${totalCreates} 项、修改 ${totalUpdates} 项、清理 ${totalDeletes} 项,已剔除 ${stats.revertedEpisodeCount} 轮撤销操作),现存 ${liveCount} 个元素(本地用户 ${attr['local-user']} / 远程协作者 ${attr['remote-user']} / AI Agent ${attr.agent})。`

  if (focus === 'report-copy') {
    return [
      '【项目汇报文案草稿】',
      headline,
      '',
      '关键协作进展:',
      ...contributorLines,
      '',
      '最近变更要点:',
      ...episodeLines.slice(-6),
    ].join('\n')
  }

  return [
    '【画布版本总结与协同归因】',
    headline,
    '参与方贡献:',
    ...contributorLines,
    '有效轮次记录:',
    ...episodeLines,
  ].join('\n')
}

export function buildCanvasVersionSummary(
  snapshot: CanvasStoreSnapshot,
  options: BuildVersionSummaryOptions = {},
): CanvasVersionSummary {
  const focus = options.focus ?? 'all'
  const limitEpisodes = options.limitEpisodes ?? DEFAULT_LIMIT_EPISODES
  const activeTransactions = resolveActiveTransactions(snapshot.transactions)
  const activeTxIds = new Set(activeTransactions.map((tx) => tx.id))

  const revertedEpisodes = new Set<string>()
  let revertedTransactionCount = 0
  for (const tx of snapshot.transactions) {
    if (tx.reverts !== undefined && tx.reverts.length > 0) continue
    if (!activeTxIds.has(tx.id)) {
      revertedTransactionCount += 1
      revertedEpisodes.add(tx.episode)
    }
  }

  const replayElements = new Map<string, Record<string, unknown>>()
  const liveElements = snapshot.document.elements

  interface EpisodeAccumulator {
    readonly episode: string
    readonly actorRole: VersionActorRole
    readonly actorId: string
    readonly actorLabel: string
    transactionCount: number
    timestampMs: number
    readonly changes: VersionEpisodeChange[]
    readonly liveIds: Set<string>
  }

  const episodeMap = new Map<string, EpisodeAccumulator>()

  for (const tx of activeTransactions) {
    const actorRole = classifyTransactionRole(tx, options.localActorIds)
    const actorLabel = resolveActorLabel(actorRole, tx.actorId, options.peerNames)
    let acc = episodeMap.get(tx.episode)
    if (acc === undefined) {
      acc = {
        episode: tx.episode,
        actorRole,
        actorId: tx.actorId,
        actorLabel,
        transactionCount: 0,
        timestampMs: tx.hlc.physical,
        changes: [],
        liveIds: new Set<string>(),
      }
      episodeMap.set(tx.episode, acc)
    }
    acc.transactionCount += 1
    acc.timestampMs = Math.max(acc.timestampMs, tx.hlc.physical)

    for (const op of tx.operations) {
      if (op.kind === 'create') {
        const record = { ...(op.element as Record<string, unknown>) }
        const id = typeof record.id === 'string' ? record.id : ''
        if (id === '') continue
        replayElements.set(id, record)
        const elementType = typeof record.type === 'string' ? record.type : 'element'
        const label = extractElementLabel(record, id)
        const isLive = id in liveElements
        if (isLive) acc.liveIds.add(id)
        acc.changes.push({
          action: 'create',
          elementId: id,
          elementType,
          label,
          detail: `新建${typeNameOf(elementType)}「${label}」`,
          isLive,
        })
      } else if (op.kind === 'update') {
        const prev = replayElements.get(op.elementId) ?? toElementRecord(liveElements[op.elementId])
        const patch = op.patch as Record<string, unknown>
        const next = { ...(prev ?? {}), ...patch }
        if (prev !== undefined || op.elementId in liveElements) {
          replayElements.set(op.elementId, next)
        }
        const elementType = typeof next.type === 'string' ? next.type : 'element'
        const label = extractElementLabel(next, op.elementId)
        const isLive = op.elementId in liveElements
        if (isLive) acc.liveIds.add(op.elementId)
        acc.changes.push({
          action: 'update',
          elementId: op.elementId,
          elementType,
          label,
          detail: describeUpdate(prev, patch, label),
          isLive,
        })
      } else {
        const prev = replayElements.get(op.elementId)
        replayElements.delete(op.elementId)
        const elementType = typeof prev?.type === 'string' ? prev.type : 'element'
        const label = extractElementLabel(prev, op.elementId)
        acc.changes.push({
          action: 'delete',
          elementId: op.elementId,
          elementType,
          label,
          detail: `删除${typeNameOf(elementType)}「${label}」`,
          isLive: false,
        })
      }
    }
  }

  const allEpisodes: VersionEpisodeSummary[] = [...episodeMap.values()]
    .filter((acc) => acc.changes.length > 0)
    .map((acc) => ({
      episode: acc.episode,
      actorRole: acc.actorRole,
      actorId: acc.actorId,
      actorLabel: acc.actorLabel,
      transactionCount: acc.transactionCount,
      timestampMs: acc.timestampMs,
      changes: acc.changes,
      liveElementIds: [...acc.liveIds].filter((id) => id in liveElements),
      summary: formatEpisodeSummary(acc.actorLabel, acc.changes),
    }))

  const contributorMap = new Map<
    string,
    {
      readonly actorRole: VersionActorRole
      readonly actorId: string
      readonly actorLabel: string
      episodeCount: number
      createCount: number
      updateCount: number
      deleteCount: number
    }
  >()

  for (const ep of allEpisodes) {
    const key = `${ep.actorRole}:${ep.actorId}`
    let contrib = contributorMap.get(key)
    if (contrib === undefined) {
      contrib = {
        actorRole: ep.actorRole,
        actorId: ep.actorId,
        actorLabel: ep.actorLabel,
        episodeCount: 0,
        createCount: 0,
        updateCount: 0,
        deleteCount: 0,
      }
      contributorMap.set(key, contrib)
    }
    contrib.episodeCount += 1
    for (const change of ep.changes) {
      if (change.action === 'create') contrib.createCount += 1
      else if (change.action === 'update') contrib.updateCount += 1
      else contrib.deleteCount += 1
    }
  }

  const contributors: VersionContributorSummary[] = [...contributorMap.values()].map((item) => ({
    ...item,
    summary: `${item.actorLabel}: 参与 ${item.episodeCount} 轮, 新建 ${item.createCount} / 修改 ${item.updateCount} / 删除 ${item.deleteCount}`,
  }))

  const slicedEpisodes = allEpisodes.slice(-limitEpisodes)
  const liveAffectedSet = new Set<string>()
  for (const ep of slicedEpisodes) {
    for (const id of ep.liveElementIds) {
      if (id in liveElements) liveAffectedSet.add(id)
    }
  }

  const liveAttributionCounts = computeLiveAttributionCounts(
    activeTransactions,
    liveElements,
    options.localActorIds,
  )

  return {
    focus,
    totalTransactions: snapshot.transactions.length,
    activeTransactionCount: activeTransactions.length,
    revertedTransactionCount,
    revertedEpisodeCount: revertedEpisodes.size,
    activeEpisodeCount: allEpisodes.length,
    liveElementCount: Object.keys(liveElements).length,
    liveAttributionCounts,
    contributors,
    episodes: slicedEpisodes,
    liveAffectedIds: [...liveAffectedSet],
    reportText: buildReportText(focus, snapshot, {
      activeEpisodeCount: allEpisodes.length,
      revertedEpisodeCount: revertedEpisodes.size,
      liveAttributionCounts,
      contributors,
      episodes: slicedEpisodes,
    }),
  }
}
