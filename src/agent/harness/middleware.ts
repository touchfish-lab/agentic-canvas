/**
 * AgentHarness 中间件管道与安全护栏辅助工具（参考 DeepSeek Harness）：
 * - beforeToolCall / afterToolCall 异步瀑布流，单个插件异常不中断主流程；
 * - 重复工具错误签名计算与批量高风险删除阈值判定（>= 3 个元素触发保护）。
 */

import type { ToolCall, ToolExecutionResult } from '../../shared/tool-protocol'
import type { AfterToolCallContext, BeforeToolCallContext, HarnessPlugin } from './types'

/** 默认不限制单轮步数（改由 DEFAULT_MAX_TURN_DURATION_MS 兜底）；仅在显式传入有限 maxSteps 时生效。 */
export const DEFAULT_MAX_STEPS = Number.POSITIVE_INFINITY

/** 单轮默认最大运行时长上限（10 分钟），防止模型或上游请求无限挂起。 */
export const DEFAULT_MAX_TURN_DURATION_MS = 10 * 60 * 1000

/** 同一工具连续触发相同错误的默认熔断阈值。 */
export const DEFAULT_MAX_CONSECUTIVE_TOOL_ERRORS = 3

/** 把单轮时长上限格式化为人类可读中文文案（如 10 分钟 / 30 秒 / 500 毫秒）。 */
export function formatTurnDurationLabel(durationMs: number): string {
  if (durationMs >= 60_000 && durationMs % 60_000 === 0) {
    return `${durationMs / 60_000} 分钟`
  }
  if (durationMs >= 1_000 && durationMs % 1_000 === 0) {
    return `${durationMs / 1_000} 秒`
  }
  if (durationMs >= 60_000) {
    return `${(durationMs / 60_000).toFixed(1)} 分钟`
  }
  if (durationMs >= 1_000) {
    return `${(durationMs / 1_000).toFixed(1)} 秒`
  }
  return `${Math.max(1, Math.round(durationMs))} 毫秒`
}

/** 未开启全局 Dry-Run 预览时，批量删除自动触发轻量确认的元素数量阈值。 */
export const DESTRUCTIVE_DELETE_THRESHOLD = 3

export type BeforeWaterfallOutcome =
  | { readonly kind: 'continue'; readonly call: ToolCall }
  | { readonly kind: 'block'; readonly call: ToolCall; readonly result: ToolExecutionResult }

/** 依次运行插件的 beforeToolCall 钩子；任一返回 block 立即短路，并始终锁死原始 callId 保持配对。 */
export async function runBeforeToolCallWaterfall(
  plugins: readonly HarnessPlugin[],
  ctx: BeforeToolCallContext,
): Promise<BeforeWaterfallOutcome> {
  const originalCallId = ctx.call.callId
  let currentCall = ctx.call
  for (const plugin of plugins) {
    if (typeof plugin.beforeToolCall !== 'function') continue
    try {
      const decision = await plugin.beforeToolCall({ ...ctx, call: currentCall })
      if (decision === undefined) continue
      if (decision.kind === 'block') {
        return {
          kind: 'block',
          call: currentCall,
          result: { ...decision.result, callId: originalCallId },
        }
      }
      if (decision.call !== undefined) {
        currentCall = { ...decision.call, callId: originalCallId }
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

/** 提取 delete_elements 去重后的非空目标元素 ID 列表。 */
export function extractDeleteTargetIds(call: ToolCall): string[] {
  if (call.toolName !== 'delete_elements') return []
  const raw = call.input.elementIds
  if (!Array.isArray(raw)) return []
  const unique = new Set<string>()
  for (const item of raw) {
    if (typeof item === 'string' && item.trim() !== '') {
      unique.add(item.trim())
    }
  }
  return [...unique]
}

/** 估算 delete_elements 工具调用的目标元素个数。 */
export function countDeleteTargets(call: ToolCall): number {
  return extractDeleteTargetIds(call).length
}

/** 判断某次工具调用是否触发「批量删除保护（>= 3 个元素）」；提供 dryRun 实际计数时以之为准。 */
export function shouldRequireDestructiveDeleteConfirm(
  call: ToolCall,
  plannedDeleteCount?: number,
): boolean {
  if (call.toolName !== 'delete_elements') return false
  const effectiveCount =
    plannedDeleteCount !== undefined ? plannedDeleteCount : countDeleteTargets(call)
  return effectiveCount >= DESTRUCTIVE_DELETE_THRESHOLD
}

// 仅统计同一轮的编辑目标，独立查询和长链路生成仍受原有时限管理。
export function turnConvergence() {
  const repeats = new Map<string, number>()
  let total = 0
  return (call: ToolCall, result: ToolExecutionResult) => {
    total++
    const raw =
      call.toolName === 'update_elements'
        ? call.input.updates
        : call.toolName === 'delete_elements'
          ? call.input.elementIds
          : null
    const ids = Array.isArray(raw)
      ? raw
          .map((item) => (typeof item === 'string' ? item : item?.elementId))
          .filter(Boolean)
          .sort()
      : []
    const key = JSON.stringify(ids)
    const count = ids.length ? (repeats.get(key) ?? 0) + 1 : 0
    if (count) repeats.set(key, count)
    const stop = count >= 8
    const hint = '相同目标已多次调整，请合并修改，用一次批量更新或整理收尾，并说明仍存在的问题。'
    return {
      stop,
      result:
        result.ok && (count >= 6 || total === 20)
          ? { ...result, summary: (result.summary ?? '') + ' ' + hint }
          : result,
    }
  }
}
