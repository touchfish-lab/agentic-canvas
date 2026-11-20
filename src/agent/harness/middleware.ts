/**
 * AgentHarness 中间件管道与安全护栏辅助工具（参考 DeepSeek Harness）：
 * - beforeToolCall / afterToolCall 异步瀑布流，单个插件异常不中断主流程；
 * - 重复工具错误签名计算与批量高风险删除阈值判定（>= 3 个元素触发保护）。
 */

import type { ToolCall, ToolExecutionResult } from '../../shared/tool-protocol'
import type { AfterToolCallContext, BeforeToolCallContext, HarnessPlugin } from './types'

/** 单轮默认最大步数上限，防止模型陷入无限工具循环。 */
export const DEFAULT_MAX_STEPS = 12

/** 同一工具连续触发相同错误的默认熔断阈值。 */
export const DEFAULT_MAX_CONSECUTIVE_TOOL_ERRORS = 3

/** 未开启全局 Dry-Run 预览时，批量删除自动触发轻量确认的元素数量阈值。 */
export const DESTRUCTIVE_DELETE_THRESHOLD = 3

export type BeforeWaterfallOutcome =
  | { readonly kind: 'continue'; readonly call: ToolCall }
  | { readonly kind: 'block'; readonly call: ToolCall; readonly result: ToolExecutionResult }

/** 依次运行插件的 beforeToolCall 钩子；任一返回 block 立即短路。 */
export async function runBeforeToolCallWaterfall(
  plugins: readonly HarnessPlugin[],
  ctx: BeforeToolCallContext,
): Promise<BeforeWaterfallOutcome> {
  let currentCall = ctx.call
  for (const plugin of plugins) {
    if (typeof plugin.beforeToolCall !== 'function') continue
    try {
      const decision = await plugin.beforeToolCall({ ...ctx, call: currentCall })
      if (decision === undefined) continue
      if (decision.kind === 'block') {
        return { kind: 'block', call: currentCall, result: decision.result }
      }
      if (decision.call !== undefined) {
        currentCall = decision.call
      }
    } catch {
      // 插件异常不得中断主 turn，安全降级继续执行
    }
  }
  return { kind: 'continue', call: currentCall }
}

/** 依次运行插件的 afterToolCall 钩子，允许按顺序变换或标注工具结果。 */
export async function runAfterToolCallWaterfall(
  plugins: readonly HarnessPlugin[],
  ctx: AfterToolCallContext,
): Promise<ToolExecutionResult> {
  let currentResult = ctx.result
  for (const plugin of plugins) {
    if (typeof plugin.afterToolCall !== 'function') continue
    try {
      const next = await plugin.afterToolCall({ ...ctx, result: currentResult })
      if (next !== undefined) {
        currentResult = next
      }
    } catch {
      // 插件异常不得破坏工具结果回传
    }
  }
  return currentResult
}

/** 计算工具失败结果的归一化签名，用于连续相同报错死循环熔断；成功返回 null。 */
export function toolErrorSignature(call: ToolCall, result: ToolExecutionResult): string | null {
  if (result.ok) return null
  return `${call.toolName}:${result.code}:${result.message.trim()}`
}

/** 估算 delete_elements 工具调用的目标元素个数。 */
export function countDeleteTargets(call: ToolCall): number {
  if (call.toolName !== 'delete_elements') return 0
  const raw = call.input.elementIds
  if (!Array.isArray(raw)) return 0
  return new Set(raw.filter((id): id is string => typeof id === 'string' && id.trim() !== '')).size
}

/** 判断某次工具调用是否触发「批量删除保护（>= 3 个元素）」。 */
export function shouldRequireDestructiveDeleteConfirm(
  call: ToolCall,
  plannedDeleteCount?: number,
): boolean {
  if (call.toolName !== 'delete_elements') return false
  const estimated = Math.max(countDeleteTargets(call), plannedDeleteCount ?? 0)
  return estimated >= DESTRUCTIVE_DELETE_THRESHOLD
}
