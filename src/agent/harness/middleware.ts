/**
 * AgentHarness 中间件管道与安全护栏辅助工具（参考 DeepSeek Harness）：
 * - beforeToolCall / afterToolCall 异步瀑布流，单个插件异常不中断主流程；
 * - 重复工具错误签名计算与批量高风险删除阈值判定（>= 3 个元素触发保护）。
 */

import type { ToolCall, ToolExecutionResult } from '../../shared/tool-protocol'
import { orderedFields } from '../toolInput'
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

// 用目标集合识别交替工具造成的震荡。新建元素没有稳定 ID，按内容识别重复批次。
function editKey({ toolName, input }: ToolCall) {
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
  const field = (item: unknown, key: string) =>
    item && typeof item === 'object' ? (item as Record<string, unknown>)[key] : undefined
  let targets: unknown[]
  switch (toolName) {
    case 'create_elements': {
      const labels = list(input.elements).map((item) => [field(item, 'kind'), field(item, 'text')])
      return labels.some(([, text]) => text) ? JSON.stringify(['create', input.layout, labels]) : ''
    }
    case 'update_elements':
      targets = [
        ...list(input.updates).map((item) => field(item, 'elementId')),
        ...list(input.highlightPath),
      ]
      break
    case 'arrange_elements':
    case 'delete_elements':
      targets = list(input.elementIds)
      break
    case 'connect_elements':
      targets = list(input.connections).flatMap((item) => [
        field(item, 'fromId'),
        field(item, 'toId'),
      ])
      break
    default:
      return null
  }
  const ids = [...new Set(targets.filter((v): v is string => typeof v === 'string' && !!v))].sort()
  return ids.length ? JSON.stringify(ids) : ''
}

/** 数组长度或节点总量的错误位置，排除 label、detail 等字段。 */
export function isMindmapBranchPath(path: string | undefined) {
  return /^\/branches(?:\/\d+(?:\/children\/\d+)*(?:\/children)?)?$/.test(path ?? '')
}

const MAX_INVALID_PARAMETER_ERRORS = 8

export function turnConvergence(limit = MAX_INVALID_PARAMETER_ERRORS) {
  const budget = Number.isFinite(limit)
    ? Math.max(1, Math.floor(limit))
    : MAX_INVALID_PARAMETER_ERRORS
  let invalidParams = 0
  const rejectedMindmaps = new Set<string>()
  const repeats = new Map<string, number>()
  let edits = 0
  return (call: ToolCall, result: ToolExecutionResult) => {
    if (result.ok) {
      // 查询成功并未修复写入参数；同一导图的失败记录保留到本轮结束。
      if (result.transaction) invalidParams = 0
    } else if (result.code === 'invalid_params') {
      invalidParams++
      // 给模型一次纠正机会。相同导图仍超出分支约束时，保留原始建议并交还用户决定。
      if (
        call.toolName === 'create_scene' &&
        call.input.template === 'mindmap' &&
        isMindmapBranchPath(result.path)
      ) {
        const key = JSON.stringify(call.input.branches, (_, value: unknown) => orderedFields(value))
        if (rejectedMindmaps.has(key)) {
          return { stop: true, result, reason: '未创建思维导图。' + result.message }
        }
        rejectedMindmaps.add(key)
      }
      if (invalidParams >= budget) {
        return {
          stop: true,
          result,
          reason: `本轮已有 ${invalidParams} 次工具参数无效，已停止重复尝试。请检查 ${call.toolName}${result.path ?? ''} 后重试。${result.message}`,
        }
      }
    }
    const key = editKey(call)
    if (key === null) return { stop: false, result, reason: '' }
    edits++
    const count = key ? (repeats.get(key) ?? 0) + 1 : 0
    if (count) repeats.set(key, count)
    const stop = count >= 8 || edits >= 24
    const reason =
      count >= 8
        ? '反复修改同一批元素，已停止本轮，请确认后继续。'
        : '本轮已执行 24 次元素编辑，已停止本轮，请确认后继续。'
    const hint =
      (count >= 6 ? '相同目标已多次调整' : '本轮已执行多次元素编辑') +
      '，请合并修改，用一次批量更新或整理收尾，并说明仍存在的问题。'
    return {
      stop,
      reason,
      result:
        result.ok && (count >= 6 || edits >= 20)
          ? { ...result, summary: (result.summary ?? '') + ' ' + (stop ? reason : hint) }
          : result,
    }
  }
}
