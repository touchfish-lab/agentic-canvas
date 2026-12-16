import type { PlannedDeletion } from '../../shared/tool-protocol'

/** 画布和抽屉必须引用同一份删除试算，不能一处报节点数、另一处报包含连线的总数。 */
export function countDeletions(deletes: readonly PlannedDeletion[]) {
  const connectorsCount = deletes.filter((item) => item.type === 'connector').length
  return { nodesCount: deletes.length - connectorsCount, connectorsCount }
}

export function formatDeletionCounts({
  nodesCount,
  connectorsCount,
}: ReturnType<typeof countDeletions>): string {
  return nodesCount === 0
    ? `将删除 ${connectorsCount} 条连线`
    : `将删除 ${nodesCount} 个元素 · 级联 ${connectorsCount} 条连线`
}
