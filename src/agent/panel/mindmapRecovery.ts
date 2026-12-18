import {
  MAX_MINDMAP_BRANCHES,
  MAX_MINDMAP_CHILDREN,
  MAX_MINDMAP_TOTAL_NODES,
} from '../../canvas/layout/validate'
import { isMindmapBranchPath } from '../harness/middleware'
import type { ChatEntry, ExecutionRecordEntry } from './types'

/** 仅使用最新一轮工具回执，草稿需经用户审阅发送，不复投超限参数。 */
export function mindmapRecoveryDraft(
  error: ChatEntry | undefined,
  records: readonly ExecutionRecordEntry[],
) {
  if (error?.kind !== 'error' || !error.turnId || !error.retryable) return
  // 同一步已有熔断时，后续工具仍会补齐 execution_failed 配对。定位实际触发熔断的参数错误。
  let index = records.length - 1
  while (index >= 0) {
    const item = records[index]!
    if (
      item.turnId !== error.turnId ||
      !item.result ||
      item.result.ok ||
      item.result.code !== 'execution_failed'
    )
      break
    index--
  }
  const record = records[index]
  if (
    record?.turnId !== error.turnId ||
    record.toolName !== 'create_scene' ||
    record.input?.template !== 'mindmap'
  )
    return
  const result = record.result
  if (
    !result ||
    result.ok ||
    result.code !== 'invalid_params' ||
    !isMindmapBranchPath(result.path) ||
    !error.message.endsWith(result.message)
  )
    return
  // 区分超限、缺少必填字段、数组过短及普通类型错误。
  const branches = record.input.branches
  if (!Array.isArray(branches)) return
  let count = 0
  let overflow = branches.length > MAX_MINDMAP_BRANCHES
  const visit = (list: unknown[], depth: number) => {
    count += list.length
    if (depth === 3) return
    for (const node of list) {
      if (
        !node ||
        typeof node !== 'object' ||
        !('children' in node) ||
        !Array.isArray(node.children)
      )
        continue
      if (node.children.length > MAX_MINDMAP_CHILDREN) overflow = true
      visit(node.children, depth + 1)
    }
  }
  visit(branches, 1)
  if (!overflow && count <= MAX_MINDMAP_TOTAL_NODES) return
  const title = typeof record.input.title === 'string' ? '「' + record.input.title + '」' : ''
  return `我同意精简上一轮的思维导图${title}。请保留核心主题，合并次要条目，一级分支 2 至 ${MAX_MINDMAP_BRANCHES} 个，每个节点最多 ${MAX_MINDMAP_CHILDREN} 个子节点，最多三级，除根外总计不超过 ${MAX_MINDMAP_TOTAL_NODES} 个节点。请说明精简了哪些内容。`
}
