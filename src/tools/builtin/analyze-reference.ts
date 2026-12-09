/** analyze_reference:本地像素启发式参考图分析,输出可解释的 artDirection。 */

import type {
  DryRunResult,
  ToolCall,
  ToolDefinition,
  ToolExecutionFailure,
  ToolExecutionResult,
} from '../protocol'
import type { BuiltinToolHandler, ToolExecutionContext } from '../registry'
import { createVisionProviders, runVisionChain } from '../../canvas/visual/providers'

export const analyzeReferenceTool: ToolDefinition = {
  name: 'analyze_reference',
  description:
    '视觉识别 provider 链:优先远程 VLM(配置 VISION_MODEL),失败/未配置时自动降级到本地像素启发式。' +
    '返回 artDirection 与 provider/attempts,不会把 heuristic 冒充成 VLM。只读。',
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

function validateImageUrl(call: ToolCall): string | ToolExecutionFailure {
  const imageUrl = typeof call.input.imageUrl === 'string' ? call.input.imageUrl.trim() : ''
  if (imageUrl === '') return invalid(call, 'imageUrl 必须是非空字符串')
  if (!/^https?:\/\//i.test(imageUrl)) return invalid(call, 'imageUrl 必须是 http(s) URL')
  return imageUrl
}

export const analyzeReferenceHandler: BuiltinToolHandler = {
  async execute(call: ToolCall, ctx: ToolExecutionContext): Promise<ToolExecutionResult> {
    void ctx
    const validated = validateImageUrl(call)
    if (typeof validated !== 'string') return validated
    const imageUrl = validated
    try {
      const result = await runVisionChain(createVisionProviders(), imageUrl)
      const fallback = result.attempts.length > 0
      return {
        ok: true,
        toolName: analyzeReferenceTool.name,
        callId: call.callId,
        affectedIds: [],
        output: result,
        summary:
          `参考图分析 provider=${result.provider}${fallback ? `(降级:${result.attempts.map((item) => item.provider).join(',')})` : ''}。` +
          (result.caption === undefined ? '' : `画面:${result.caption}。`) +
          `${result.rationale.join('; ')}。` +
          (result.analysis === undefined
            ? ''
            : `尺寸 ${result.analysis.width}×${result.analysis.height}, 亮度 ${result.analysis.brightness.toFixed(2)}。`) +
          'provider 结果不是用户明确风格时,以用户要求为准。',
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
    const validated = validateImageUrl(call)
    if (typeof validated !== 'string') return { kind: 'error', error: validated }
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
