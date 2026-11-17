/** search_elements:可插拔画布元素检索(支持关键词、语义向量与混合模式),只读不修改画布。 */

import type {
  DryRunResult,
  ToolCall,
  ToolDefinition,
  ToolExecutionFailure,
  ToolExecutionResult,
} from '../protocol'
import type { BuiltinToolHandler, ToolExecutionContext } from '../registry'
import {
  createHybridElementSearcher,
  type CanvasElementSearcher,
  type ElementSearchMatch,
  type SearchMode,
} from '../../agent/search'

export type { ElementSearchMatch }

const MAX_LIMIT = 20
const VALID_MODES: readonly SearchMode[] = ['keyword', 'semantic', 'hybrid']

export interface SearchElementsHandlerOptions {
  readonly searcher?: CanvasElementSearcher
  readonly defaultMode?: SearchMode
}

export const searchElementsTool: ToolDefinition = {
  name: 'search_elements',
  description:
    '按关键词或语义相似度检索当前画布元素,返回元素 ID、类型、文本和 spec 摘要。' +
    '画布较大或用户问“哪些元素/在哪/找出所有…”时先用本工具定位,再用 update/delete 的 ID。' +
    '支持 mode="keyword"|"semantic"|"hybrid",未配置向量服务时自动回退关键词检索。只读,不修改画布。',
  inputSchema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: '检索关键词或自然语言查询' },
      limit: { type: 'number', description: `最多返回数量,1-${MAX_LIMIT}` },
      mode: {
        type: 'string',
        enum: ['keyword', 'semantic', 'hybrid'],
        description: '检索模式:keyword(精确关键词) / semantic(语义向量) / hybrid(混合)',
      },
    },
    required: ['query'],
    additionalProperties: false,
  },
}

function invalid(call: ToolCall, message: string, path = '/query'): ToolExecutionFailure {
  return {
    ok: false,
    toolName: searchElementsTool.name,
    callId: call.callId,
    code: 'invalid_params',
    message,
    path,
  }
}

function parseMode(raw: unknown): SearchMode | undefined | 'invalid' {
  if (raw === undefined) return undefined
  if (typeof raw === 'string' && (VALID_MODES as readonly string[]).includes(raw)) {
    return raw as SearchMode
  }
  return 'invalid'
}

export function createSearchElementsHandler(
  options: SearchElementsHandlerOptions = {},
): BuiltinToolHandler {
  const searcher = options.searcher ?? createHybridElementSearcher()

  return {
    async execute(call: ToolCall, ctx: ToolExecutionContext): Promise<ToolExecutionResult> {
      const query = typeof call.input.query === 'string' ? call.input.query.trim() : ''
      if (query === '') return invalid(call, 'query 必须是非空字符串')
      if (query.length > 80) return invalid(call, 'query 不能超过 80 字符')

      const rawLimit = call.input.limit
      const limit = rawLimit === undefined ? 8 : typeof rawLimit === 'number' ? rawLimit : NaN
      if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
        return invalid(call, `limit 必须是 1-${MAX_LIMIT} 的整数`, '/limit')
      }

      const parsedMode = parseMode(call.input.mode)
      if (parsedMode === 'invalid') {
        return invalid(call, 'mode 必须是 keyword / semantic / hybrid 之一', '/mode')
      }
      const mode = parsedMode ?? options.defaultMode

      const elements = Object.values(ctx.store.getDocument().elements)
      const response = await searcher.search(elements, {
        query,
        limit,
        ...(mode === undefined ? {} : { mode }),
      })

      const output = {
        query: response.query,
        mode: response.mode,
        effectiveProvider: response.effectiveProvider,
        ...(response.degradedReason === undefined
          ? {}
          : { degradedReason: response.degradedReason }),
        matches: response.matches,
        total: response.total,
      }

      if (response.matches.length === 0) {
        return {
          ok: true,
          toolName: searchElementsTool.name,
          callId: call.callId,
          affectedIds: [],
          output,
          summary: `未找到匹配“${query}”的元素。`,
        }
      }

      const modeNote =
        response.degradedReason === undefined
          ? `[${response.effectiveProvider}]`
          : `[已回退 ${response.effectiveProvider}: ${response.degradedReason}]`
      const summary = [
        `找到 ${response.total} 个匹配“${query}”的元素 ${modeNote},返回前 ${response.matches.length} 个:`,
        ...response.matches.map(
          (match) =>
            `- ${match.id} (${match.type}${match.kind === undefined ? '' : `/${match.kind}`}): ${match.text || match.snippet}`,
        ),
      ].join('\n')

      return {
        ok: true,
        toolName: searchElementsTool.name,
        callId: call.callId,
        affectedIds: response.matches.map((match) => match.id),
        output,
        summary,
      }
    },

    async dryRun(call: ToolCall): Promise<DryRunResult> {
      const query = typeof call.input.query === 'string' ? call.input.query.trim() : ''
      if (query === '') {
        return { kind: 'error', error: invalid(call, 'query 必须是非空字符串') }
      }
      const parsedMode = parseMode(call.input.mode)
      if (parsedMode === 'invalid') {
        return {
          kind: 'error',
          error: invalid(call, 'mode 必须是 keyword / semantic / hybrid 之一', '/mode'),
        }
      }
      return {
        kind: 'plan',
        plan: {
          toolName: searchElementsTool.name,
          callId: call.callId,
          creates: [],
          updates: [],
          deletes: [],
        },
      }
    },
  }
}

export const searchElementsHandler: BuiltinToolHandler = createSearchElementsHandler()
