/**
 * 画布元素归因推导引擎 (A3 / P1 挑战项: 区分本地用户、AI Agent 与远程协作者操作)
 *
 * 设计要点:
 * 1. 不改动 CanvasElement 持久化 schema, 直接从 Store 的归因事务流实时派生
 * 2. 逆向扫描事务流并解析 `reverts` 链: 被撤销的事务不再计为有效作者, 重做(撤销之撤销)自动恢复原归因
 * 3. 同时识别三类来源: 本地用户 (`user`)、Agent 工具 (`agent`)、远程协作者 (`remote`)
 */

import type { CanvasElement } from '../shared/element'
import type { AttributedTransaction, HlcTimestamp } from '../shared/transaction'
import { LOCAL_USER_ACTOR_ID } from './interactions/userTransactions'

/** 元素视觉归因类别 */
export type AttributionKind = 'user' | 'agent' | 'remote'

/** 单个元素的最后有效写入归因信息 */
export interface ElementAttribution {
  readonly kind: AttributionKind
  readonly origin: 'user' | 'agent'
  readonly actorId: string
  readonly episode: string
  readonly transactionId: string
  readonly hlc: HlcTimestamp
}

/** 当前画布的归因映射与分类计数 */
export interface CanvasAttributionSummary {
  readonly byElementId: Readonly<Record<string, ElementAttribution>>
  readonly counts: Readonly<Record<AttributionKind, number>>
}

/** 归因类别对应的视觉配色与短标签 */
export const ATTRIBUTION_PALETTE: Readonly<
  Record<
    AttributionKind,
    {
      readonly badgeBg: string
      readonly badgeText: string
      readonly accent: string
      readonly shortLabel: string
      readonly fullLabel: string
    }
  >
> = {
  user: {
    badgeBg: '#2d4a5e',
    badgeText: '#ffffff',
    accent: '#4a6b82',
    shortLabel: '我',
    fullLabel: '本地用户',
  },
  agent: {
    badgeBg: '#6d28d9',
    badgeText: '#ffffff',
    accent: '#8b5cf6',
    shortLabel: 'AI',
    fullLabel: 'AI Agent',
  },
  remote: {
    badgeBg: '#0369a1',
    badgeText: '#ffffff',
    accent: '#0ea5e9',
    shortLabel: '协',
    fullLabel: '远程协作者',
  },
}

/**
 * 过滤出未被有效撤销的归因事务列表(保持原时间正序)。
 *
 * 算法: 从末尾向前遍历, 维护 `revertedIds`:
 * - 若当前事务 ID 已在 `revertedIds` 中, 说明它被后续的撤销/重做回退, 直接跳过(其自身的 reverts 亦失效);
 * - 否则若当前事务携带非空 `reverts`, 说明它是一条生效中的撤销/重做逆向事务, 将其回退目标加入 `revertedIds` 并跳过自身;
 * - 其余事务即为当前仍生效的正向编辑事务。
 */
export function resolveActiveTransactions(
  transactions: readonly AttributedTransaction[],
): AttributedTransaction[] {
  const revertedIds = new Set<string>()
  const activeReversed: AttributedTransaction[] = []

  for (let index = transactions.length - 1; index >= 0; index -= 1) {
    const tx = transactions[index]
    if (tx === undefined) continue
    if (revertedIds.has(tx.id)) {
      continue
    }
    if (tx.reverts !== undefined && tx.reverts.length > 0) {
      for (const targetId of tx.reverts) {
        revertedIds.add(targetId)
      }
      continue
    }
    activeReversed.push(tx)
  }

  activeReversed.reverse()
  return activeReversed
}

function toLocalSet(localActorIds?: string | ReadonlySet<string>): ReadonlySet<string> {
  if (localActorIds === undefined) {
    return new Set([LOCAL_USER_ACTOR_ID])
  }
  if (typeof localActorIds === 'string') {
    return new Set([LOCAL_USER_ACTOR_ID, localActorIds])
  }
  return new Set([LOCAL_USER_ACTOR_ID, ...localActorIds])
}

/**
 * 推导当前画布所有可见元素的有效归因与统计数量
 *
 * @param transactions Store 中的事务历史
 * @param elements 当前文档中的元素字典
 * @param localActorIds 本地用户 actorId(支持同时传入单机默认 ID 与当前协同会话 ID)
 */
export function deriveElementAttributions(
  transactions: readonly AttributedTransaction[],
  elements: Readonly<Record<string, CanvasElement>>,
  localActorIds?: string | ReadonlySet<string>,
): CanvasAttributionSummary {
  const localSet = toLocalSet(localActorIds)
  const activeTransactions = resolveActiveTransactions(transactions)
  const rawById: Record<string, ElementAttribution> = {}

  for (const tx of activeTransactions) {
    const kind: AttributionKind =
      tx.origin === 'agent' ? 'agent' : localSet.has(tx.actorId) ? 'user' : 'remote'
    const attribution: ElementAttribution = {
      kind,
      origin: tx.origin,
      actorId: tx.actorId,
      episode: tx.episode,
      transactionId: tx.id,
      hlc: tx.hlc,
    }

    for (const op of tx.operations) {
      if (op.kind === 'create') {
        const id = (op.element as { id?: unknown }).id
        if (typeof id === 'string') {
          rawById[id] = attribution
        }
      } else if (op.kind === 'update') {
        rawById[op.elementId] = attribution
      } else if (op.kind === 'delete') {
        delete rawById[op.elementId]
      }
    }
  }

  const byElementId: Record<string, ElementAttribution> = {}
  const counts: Record<AttributionKind, number> = {
    user: 0,
    agent: 0,
    remote: 0,
  }

  for (const [id, element] of Object.entries(elements)) {
    if (element.type === 'scene') continue
    const found = rawById[id]
    if (found !== undefined) {
      byElementId[id] = found
      counts[found.kind] += 1
    }
  }

  return { byElementId, counts }
}

/** 生成用于角标展示的简短归因文字 */
export function formatAttributionBadge(attribution: ElementAttribution): string {
  if (attribution.kind === 'agent') return 'AI'
  if (attribution.kind === 'user') return '我'
  const clean = attribution.actorId.replace(/^(peer|collab|user)[-_]/i, '').slice(0, 4)
  return clean ? `协·${clean}` : '远程'
}
