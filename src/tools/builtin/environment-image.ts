/** environment_image:搜索场馆/城市实景图,作为没有官方现场图时的示意背景。 */

import type {
  DryRunResult,
  ToolCall,
  ToolDefinition,
  ToolExecutionFailure,
  ToolExecutionResult,
} from '../protocol'
import type { BuiltinToolHandler, ToolExecutionContext } from '../registry'

export const environmentImageTool: ToolDefinition = {
  name: 'environment_image',
  description:
    '搜索场馆/城市实景图(Wikimedia Commons),返回带许可、作者和来源页的图片。' +
    '用于没有官方赛事现场图时的“场馆/城市示意图”背景,不得当成官方现场图。只读。',
  inputSchema: {
    type: 'object',
    properties: {
      query: {
        type: 'string',
        description: '地点/场馆,如“Singapore Indoor Stadium”或“新加坡 滨海湾”',
      },
    },
    required: ['query'],
    additionalProperties: false,
  },
}

function invalid(call: ToolCall, message: string): ToolExecutionFailure {
  return {
    ok: false,
    toolName: environmentImageTool.name,
    callId: call.callId,
    code: 'invalid_params',
    message,
    path: '/query',
  }
}

export const environmentImageHandler: BuiltinToolHandler = {
  async execute(call: ToolCall, ctx: ToolExecutionContext): Promise<ToolExecutionResult> {
    if (ctx.signal?.aborted) {
      return {
        ok: false,
        toolName: environmentImageTool.name,
        callId: call.callId,
        code: 'execution_failed',
        message: '本轮已停止，场馆图搜索已取消',
      }
    }
    const query = typeof call.input.query === 'string' ? call.input.query.trim() : ''
    if (query === '') return invalid(call, 'query 必须是非空字符串')
    let response: Response
    try {
      response = await fetch('/api/environment-image', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query }),
        ...(ctx.signal === undefined ? {} : { signal: ctx.signal }),
      })
    } catch (error) {
      if (ctx.signal?.aborted) {
        return {
          ok: false,
          toolName: environmentImageTool.name,
          callId: call.callId,
          code: 'execution_failed',
          message: '本轮已停止，场馆图搜索已取消',
        }
      }
      throw error
    }
    const payload = (await response.json().catch(() => ({}))) as {
      image?: {
        url: string
        sourceUrl: string
        alt: string
        license?: string
        author?: string
        width?: number
        height?: number
      }
      error?: string
    }
    if (!response.ok || payload.image === undefined) {
      return {
        ok: false,
        toolName: environmentImageTool.name,
        callId: call.callId,
        code: 'execution_failed',
        message: payload.error ?? `场馆图搜索失败(HTTP ${response.status})`,
      }
    }
    const image = payload.image
    return {
      ok: true,
      toolName: environmentImageTool.name,
      callId: call.callId,
      affectedIds: [],
      output: {
        image,
        attribution: {
          license: image.license,
          author: image.author,
          sourceUrl: image.sourceUrl,
        },
        note: '场馆/城市示意图,不是赛事现场图;footer 必须注明来源和许可。',
      },
      summary:
        `找到场馆/城市示意图:${image.alt}。来源 ${image.sourceUrl};` +
        `许可 ${image.license ?? '未标注'};作者 ${image.author ?? '未标注'}。` +
        '可作为 create_scene.image.url,但 footer 必须写“示意图”与来源。',
    }
  },

  async dryRun(call: ToolCall): Promise<DryRunResult> {
    const query = typeof call.input.query === 'string' ? call.input.query.trim() : ''
    if (query === '') return { kind: 'error', error: invalid(call, 'query 必须是非空字符串') }
    return {
      kind: 'plan',
      plan: {
        toolName: environmentImageTool.name,
        callId: call.callId,
        creates: [],
        updates: [],
        deletes: [],
      },
    }
  },
}
