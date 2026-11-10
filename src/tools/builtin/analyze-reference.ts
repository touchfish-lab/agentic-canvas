/** analyze_reference:本地像素启发式参考图分析,输出可解释的 artDirection。 */

import type {
  DryRunResult,
  ToolCall,
  ToolDefinition,
  ToolExecutionFailure,
  ToolExecutionResult,
} from '../protocol'
import type { BuiltinToolHandler, ToolExecutionContext } from '../registry'
import {
  analyzeReferencePixels,
  decodeReferencePixels,
  suggestReferenceDirection,
} from '../../canvas/visual/reference'

export const analyzeReferenceTool: ToolDefinition = {
  name: 'analyze_reference',
  description:
    '分析一张参考海报/照片的尺寸、亮度、饱和度和主色,给出可解释的 artDirection(构图/标题质感/调色)。' +
    '这是本地启发式,不是视觉模型;只提取可验证的像素统计。只读。',
  inputSchema: {
    type: 'object',
    properties: {
      imageUrl: { type: 'string', description: '参考图 URL(必须可经 /api/image 读取)' },
    },
    required: ['imageUrl'],
    additionalProperties: false,
  },
}

function invalid(call: ToolCall, message: string): ToolExecutionFailure {
  return {
    ok: false,
    toolName: analyzeReferenceTool.name,
    callId: call.callId,
    code: 'invalid_params',
    message,
    path: '/imageUrl',
  }
}

export const analyzeReferenceHandler: BuiltinToolHandler = {
  async execute(call: ToolCall, ctx: ToolExecutionContext): Promise<ToolExecutionResult> {
    void ctx
    const imageUrl = typeof call.input.imageUrl === 'string' ? call.input.imageUrl.trim() : ''
    if (imageUrl === '') return invalid(call, 'imageUrl 必须是非空字符串')
    if (!/^https?:\/\//i.test(imageUrl)) return invalid(call, 'imageUrl 必须是 http(s) URL')
    try {
      const { pixels, width, height } = await decodeReferencePixels(imageUrl)
      const analysis = analyzeReferencePixels(pixels, width, height)
      const direction = suggestReferenceDirection(analysis)
      return {
        ok: true,
        toolName: analyzeReferenceTool.name,
        callId: call.callId,
        affectedIds: [],
        output: { analysis, ...direction },
        summary:
          `参考图 ${analysis.width}×${analysis.height}, 亮度 ${analysis.brightness.toFixed(2)}, ` +
          `饱和度 ${analysis.saturation.toFixed(2)}; ${direction.rationale.join('; ')}。` +
          '这是像素启发式,不是语义视觉模型;如用户有明确风格要求,以用户要求为准。',
      }
    } catch (error) {
      return {
        ok: false,
        toolName: analyzeReferenceTool.name,
        callId: call.callId,
        code: 'execution_failed',
        message: error instanceof Error ? error.message : String(error),
      }
    }
  },

  async dryRun(call: ToolCall): Promise<DryRunResult> {
    const imageUrl = typeof call.input.imageUrl === 'string' ? call.input.imageUrl.trim() : ''
    if (imageUrl === '') return { kind: 'error', error: invalid(call, 'imageUrl 必须是非空字符串') }
    return {
      kind: 'plan',
      plan: {
        toolName: analyzeReferenceTool.name,
        callId: call.callId,
        creates: [],
        updates: [],
        deletes: [],
      },
    }
  },
}
