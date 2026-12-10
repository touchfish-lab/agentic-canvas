/**
 * 归因透镜的瞬态高亮派生层（issue #195）。
 *
 * 只从已有执行记录、审计条目与元素归因字典做纯函数推导：
 * - 不写 CanvasStore、不产生事务、不改归因数据模型；
 * - 悬停 / 键盘 focus 时由 UI 层调用，离开时清空集合。
 */

import type { ToolExecutionResult } from '../shared/tool-protocol'
import type { AuditLogEntry } from './auditTrail'
import { ATTRIBUTION_PALETTE, type AttributionKind, type ElementAttribution } from './attribution'
import { LOCAL_USER_ACTOR_ID } from './interactions/userTransactions'

/** 画布渲染层承载的瞬态高亮叠加层数据 */
export interface TransientHighlight {
  readonly ids: readonly string[]
  readonly origin: AttributionKind
}

/** 去掉重复 id，保持首次出现顺序，便于 E2E 精确比对集合 */
function uniqueIds(ids: readonly (readonly string[])[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const group of ids) {
    for (const id of group) {
      if (id === '' || seen.has(id)) continue
      seen.add(id)
      result.push(id)
    }
  }
  return result
}

/** 面板执行记录的最小结构：只依赖 shared 工具协议，不反向依赖 agent/panel 视图类型 */
export interface EpisodeRecordLike {
  readonly episode: string
  readonly status: 'running' | 'success' | 'failure'
  readonly result?: ToolExecutionResult
}

/** 某一轮执行记录全部成功结果的受影响元素并集 */
export function affectedIdsForEpisode(
  records: readonly EpisodeRecordLike[],
  episode: string,
): string[] {
  return uniqueIds(
    records
      .filter(
        (record) =>
          record.episode === episode && record.status === 'success' && record.result?.ok === true,
      )
      .map((record) => (record.result?.ok === true ? record.result.affectedIds : [])),
  )
}

/** 某条操作时间线记录的受影响元素集合 */
export function affectedIdsForAuditEntry(entry: AuditLogEntry): string[] {
  return uniqueIds([entry.affectedIds])
}

/** 某条执行记录的归因类别：优先用事务 origin / actorId，缺省回落 agent */
export function attributionKindForRecord(record: EpisodeRecordLike): AttributionKind {
  const tx =
    record.status === 'success' && record.result?.ok === true
      ? record.result.transaction
      : undefined
  if (tx === undefined) return 'agent'
  if (tx.origin === 'agent') return 'agent'
  return tx.actorId === LOCAL_USER_ACTOR_ID ? 'user' : 'remote'
}

/** 某一轮的归因类别：取该轮首条带事务的成功记录 */
export function attributionKindForEpisode(
  records: readonly EpisodeRecordLike[],
  episode: string,
): AttributionKind {
  const first = records.find(
    (record) =>
      record.episode === episode &&
      record.status === 'success' &&
      record.result?.ok === true &&
      record.result.transaction !== undefined,
  )
  return first === undefined ? 'agent' : attributionKindForRecord(first)
}

/** 某位协作者作为最后有效写入者的元素集合（本地用户传本地 actorId 集合） */
export function elementIdsForActor(
  attributions: Readonly<Record<string, ElementAttribution>>,
  actorIds: readonly string[],
): string[] {
  const actors = new Set(actorIds)
  return Object.entries(attributions)
    .filter(([, attribution]) => actors.has(attribution.actorId))
    .map(([id]) => id)
}

/** 瞬态高亮外环颜色：沿用归因图例既有配色，不引入新色板 */
export function transientHighlightColor(origin: AttributionKind): string {
  return ATTRIBUTION_PALETTE[origin].accent
}
