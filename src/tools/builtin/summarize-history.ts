/** summarize_canvas_history:只读工具,重演有效归因事务流并总结「谁改了什么」与版本汇报提纲。 */

import type {
  DryRunResult,
  ToolCall,
  ToolDefinition,
  ToolExecutionFailure,
  ToolExecutionResult,
} from '../protocol'
import type { BuiltinToolHandler, ToolExecutionContext } from '../registry'
import type { CanvasStoreSnapshot } from '../../shared/store'
import {
  buildCanvasVersionSummary,
  type VersionSummaryFocus,
} from '../../agent/context/version-summary'

const VALID_FOCUS: readonly VersionSummaryFocus[] = [
  'all',
  'who-changed-what',
  'version-summary',
  'report-copy',
]
const MAX_LIMIT_EPISODES = 50

export interface SummarizeCanvasHistoryDeps {
  readonly getStoreSnapshot?: () => CanvasStoreSnapshot
  readonly getLocalActorIds?: () => string | ReadonlySet<string> | undefined
  readonly getPeerNames?: () => Readonly<Record<string, string>> | undefined
}

export const summarizeCanvasHistoryTool: ToolDefinition = {
  name: 'summarize_canvas_history',
  description:
    '汇总画布有效编辑历史与多人协同归因(区分本地用户、远程协作者与 AI Agent),' +
    '支持还原已删除元素的原始名称、剔除已撤销轮次并生成版本总结或项目汇报文案提纲。' +
    '只读,不修改画布。',
  inputSchema: {
    type: 'object',
    properties: {
      focus: {
        type: 'string',
        enum: ['all', 'who-changed-what', 'version-summary', 'report-copy'],
        description:
          '输出侧重点:who-changed-what(谁改了什么) / version-summary(版本演进) / report-copy(汇报文案) / all(完整汇总)',
      },
      limitEpisodes: {
        type: 'number',
        description: `最多回溯的有效轮次数,1-${MAX_LIMIT_EPISODES},默认 20`,
      },
    },
    additionalProperties: false,
  },
}

function invalid(call: ToolCall, message: string, path: string): ToolExecutionFailure {
  return {
    ok: false,
    toolName: summarizeCanvasHistoryTool.name,
    callId: call.callId,
    code: 'invalid_params',
    message,
    path,
  }
}

function parseFocus(raw: unknown): VersionSummaryFocus | 'invalid' {
  if (raw === undefined) return 'all'
  if (typeof raw === 'string' && (VALID_FOCUS as readonly string[]).includes(raw)) {
    return raw as VersionSummaryFocus
  }
  return 'invalid'
}

function parseLimitEpisodes(raw: unknown): number | 'invalid' {
  if (raw === undefined) return 20
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 && raw <= MAX_LIMIT_EPISODES) {
    return raw
  }
  return 'invalid'
}

export function createSummarizeCanvasHistoryHandler(
  deps: SummarizeCanvasHistoryDeps = {},
): BuiltinToolHandler {
  return {
    async execute(call: ToolCall, ctx: ToolExecutionContext): Promise<ToolExecutionResult> {
      const focus = parseFocus(call.input.focus)
      if (focus === 'invalid') {
        return invalid(
          call,
          'focus 必须是 all / who-changed-what / version-summary / report-copy 之一',
          '/focus',
        )
      }
      const limitEpisodes = parseLimitEpisodes(call.input.limitEpisodes)
      if (limitEpisodes === 'invalid') {
        return invalid(
          call,
          `limitEpisodes 必须是 1-${MAX_LIMIT_EPISODES} 的整数`,
          '/limitEpisodes',
        )
      }

      const snapshot: CanvasStoreSnapshot = deps.getStoreSnapshot
        ? deps.getStoreSnapshot()
        : {
            document: ctx.store.getDocument(),
            selectedIds: [],
            highlightedIds: [],
            focusedId: null,
            transactions: [],
          }

      const summary = buildCanvasVersionSummary(snapshot, {
        focus,
        limitEpisodes,
        localActorIds: deps.getLocalActorIds?.(),
        peerNames: deps.getPeerNames?.(),
      })

      return {
        ok: true,
        toolName: summarizeCanvasHistoryTool.name,
        callId: call.callId,
        affectedIds: summary.liveAffectedIds,
        output: summary,
        summary: summary.reportText,
      }
    },

    async dryRun(call: ToolCall): Promise<DryRunResult> {
      const focus = parseFocus(call.input.focus)
      if (focus === 'invalid') {
        return {
          kind: 'error',
          error: invalid(
            call,
            'focus 必须是 all / who-changed-what / version-summary / report-copy 之一',
            '/focus',
          ),
        }
      }
      const limitEpisodes = parseLimitEpisodes(call.input.limitEpisodes)
      if (limitEpisodes === 'invalid') {
        return {
          kind: 'error',
          error: invalid(
            call,
            `limitEpisodes 必须是 1-${MAX_LIMIT_EPISODES} 的整数`,
            '/limitEpisodes',
          ),
        }
      }
      return {
        kind: 'plan',
        plan: {
          toolName: summarizeCanvasHistoryTool.name,
          callId: call.callId,
          creates: [],
          updates: [],
          deletes: [],
        },
      }
    },
  }
}

export const summarizeCanvasHistoryHandler: BuiltinToolHandler =
  createSummarizeCanvasHistoryHandler()
