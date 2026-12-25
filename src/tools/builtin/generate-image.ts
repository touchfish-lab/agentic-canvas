/** generate_image:调用本机 ComfyUI provider 生成图片;未配置时明确失败,不伪造。 */

import type {
  DryRunResult,
  ToolCall,
  ToolDefinition,
  ToolExecutionFailure,
  ToolExecutionResult,
} from '../protocol'
import type { BuiltinToolHandler, ToolExecutionContext } from '../registry'

interface GeneratedImageResponse {
  readonly url: string
  readonly width?: number
  readonly height?: number
}

export const generateImageTool: ToolDefinition = {
  name: 'generate_image',
  description:
    '用本机 ComfyUI 生成一张图片,返回同源 /api/generated/... URL,可直接作为 create_scene.image.url。' +
    '只在确实需要插画/合成/无现成照片时使用;未配置 ComfyUI 时会返回明确错误。',
  inputSchema: {
    type: 'object',
    properties: {
      prompt: { type: 'string', description: '画面描述,越具体越好' },
      negativePrompt: { type: 'string', description: '可选的负面提示' },
      width: {
        type: 'integer',
        description: '宽,256-2048 且 8 的倍数',
        minimum: 256,
        maximum: 2048,
      },
      height: {
        type: 'integer',
        description: '高,256-2048 且 8 的倍数',
        minimum: 256,
        maximum: 2048,
      },
    },
    required: ['prompt'],
    additionalProperties: false,
  },
}

function invalid(call: ToolCall, message: string): ToolExecutionFailure {
  return {
    ok: false,
    toolName: generateImageTool.name,
    callId: call.callId,
    code: 'invalid_params',
    message,
    path: '/prompt',
  }
}

export const generateImageHandler: BuiltinToolHandler = {
  async execute(call: ToolCall, ctx: ToolExecutionContext): Promise<ToolExecutionResult> {
    if (ctx.signal?.aborted) {
      return {
        ok: false,
        toolName: generateImageTool.name,
        callId: call.callId,
        code: 'execution_failed',
        message: '本轮已停止，图片生成已取消',
      }
    }
    const prompt = typeof call.input.prompt === 'string' ? call.input.prompt.trim() : ''
    if (prompt === '') return invalid(call, 'prompt 必须是非空字符串')
    const width = typeof call.input.width === 'number' ? call.input.width : 1024
    const height = typeof call.input.height === 'number' ? call.input.height : 1024
    let response: Response
    try {
      response = await fetch('/api/image-gen', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt,
          width,
          height,
          ...(typeof call.input.negativePrompt === 'string' && call.input.negativePrompt !== ''
            ? { negativePrompt: call.input.negativePrompt }
            : {}),
        }),
        ...(ctx.signal === undefined ? {} : { signal: ctx.signal }),
      })
    } catch (error) {
      if (ctx.signal?.aborted) {
        return {
          ok: false,
          toolName: generateImageTool.name,
          callId: call.callId,
          code: 'execution_failed',
          message: '本轮已停止，图片生成已取消',
        }
      }
      throw error
    }
    const payload = (await response.json().catch(() => ({}))) as Partial<GeneratedImageResponse> & {
      error?: string
    }
    if (!response.ok || typeof payload.url !== 'string') {
      return {
        ok: false,
        toolName: generateImageTool.name,
        callId: call.callId,
        code: 'execution_failed',
        message: payload.error ?? `图片生成失败(HTTP ${response.status})`,
      }
    }
    return {
      ok: true,
      toolName: generateImageTool.name,
      callId: call.callId,
      affectedIds: [],
      output: {
        image: {
          url: payload.url,
          alt: prompt,
        },
        provider: 'comfyui',
        width,
        height,
      },
      summary: `已生成本地图片 ${payload.url};可作为 create_scene.image.url 使用。`,
    }
  },

  async dryRun(call: ToolCall): Promise<DryRunResult> {
    const prompt = typeof call.input.prompt === 'string' ? call.input.prompt.trim() : ''
    if (prompt === '') return { kind: 'error', error: invalid(call, 'prompt 必须是非空字符串') }
    return {
      kind: 'plan',
      plan: {
        toolName: generateImageTool.name,
        callId: call.callId,
        creates: [],
        updates: [],
        deletes: [],
      },
    }
  },
}
