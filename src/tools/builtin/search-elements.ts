/** search_elements:按关键词检索画布元素,大画布下先定位再让模型读细节。 */

import type {
  DryRunResult,
  ToolCall,
  ToolDefinition,
  ToolExecutionFailure,
  ToolExecutionResult,
} from '../protocol'
import type { BuiltinToolHandler, ToolExecutionContext } from '../registry'
import type { CanvasElement } from '../../shared/element'

const MAX_LIMIT = 20

export interface ElementSearchMatch {
  readonly id: string
  readonly type: CanvasElement['type']
  readonly kind?: string
  readonly text: string
  readonly snippet: string
  readonly score: number
}

export const searchElementsTool: ToolDefinition = {
  name: 'search_elements',
  description:
    '按关键词检索当前画布元素,返回元素 ID、类型、文本和 spec 摘要。' +
    '画布较大或用户问“哪些元素/在哪/找出所有…”时先用本工具定位,再用 update/delete 的 ID。' +
    '只读,不修改画布。',
  inputSchema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: '关键词,支持空格分隔多个词' },
      limit: { type: 'number', description: `最多返回数量,1-${MAX_LIMIT}` },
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

function elementText(element: CanvasElement): { text: string; snippet: string; kind?: string } {
  switch (element.type) {
    case 'text':
    case 'shape':
      return { text: element.text, snippet: element.text.slice(0, 160), kind: element.type }
    case 'connector':
      return { text: element.text ?? '', snippet: 'connector', kind: 'connector' }
    case 'image':
      return { text: element.alt ?? '图片', snippet: element.src.slice(0, 120), kind: 'image' }
    case 'scene': {
      const spec = JSON.stringify(element.spec)
      return {
        text: element.title,
        snippet: `${element.template} · ${spec.slice(0, 160)}`,
        kind: element.template,
      }
    }
  }
}

function matchElement(
  element: CanvasElement,
  tokens: readonly string[],
): ElementSearchMatch | undefined {
  const { text, snippet, kind } = elementText(element)
  const haystack = [text, snippet, kind ?? '', element.id].join(' ').toLowerCase()
  if (!tokens.every((token) => haystack.includes(token))) return undefined
  let score = tokens.reduce((sum, token) => sum + (haystack.split(token).length - 1), 0)
  if (tokens.some((token) => text.toLowerCase().includes(token))) score += 3
  if (kind !== undefined && tokens.some((token) => kind.toLowerCase().includes(token))) score += 2
  return {
    id: element.id,
    type: element.type,
    ...(kind === undefined ? {} : { kind }),
    text: text.slice(0, 120),
    snippet,
    score,
  }
}

export const searchElementsHandler: BuiltinToolHandler = {
  async execute(call: ToolCall, ctx: ToolExecutionContext): Promise<ToolExecutionResult> {
    const query = typeof call.input.query === 'string' ? call.input.query.trim() : ''
    if (query === '') return invalid(call, 'query 必须是非空字符串')
    if (query.length > 80) return invalid(call, 'query 不能超过 80 字符')
    const rawLimit = call.input.limit
    const limit = rawLimit === undefined ? 8 : typeof rawLimit === 'number' ? rawLimit : NaN
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
      return invalid(call, `limit 必须是 1-${MAX_LIMIT} 的整数`, '/limit')
    }
    const tokens = query.toLowerCase().split(/\s+/).filter(Boolean)
    const matches: ElementSearchMatch[] = []
    for (const element of Object.values(ctx.store.getDocument().elements)) {
      const match = matchElement(element, tokens)
      if (match !== undefined) matches.push(match)
    }
    matches.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    const results = matches.slice(0, limit)
    if (results.length === 0) {
      return {
        ok: true,
        toolName: searchElementsTool.name,
        callId: call.callId,
        affectedIds: [],
        output: { query, matches: [] },
        summary: `未找到匹配“${query}”的元素。`,
      }
    }
    const summary = [
      `找到 ${matches.length} 个匹配“${query}”的元素,返回前 ${results.length} 个:`,
      ...results.map(
        (match) =>
          `- ${match.id} (${match.type}${match.kind === undefined ? '' : `/${match.kind}`}): ${match.text || match.snippet}`,
      ),
    ].join('\n')
    return {
      ok: true,
      toolName: searchElementsTool.name,
      callId: call.callId,
      affectedIds: results.map((match) => match.id),
      output: { query, matches: results, total: matches.length },
      summary,
    }
  },

  async dryRun(call: ToolCall): Promise<DryRunResult> {
    const query = typeof call.input.query === 'string' ? call.input.query.trim() : ''
    if (query === '') {
      return { kind: 'error', error: invalid(call, 'query 必须是非空字符串') }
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
