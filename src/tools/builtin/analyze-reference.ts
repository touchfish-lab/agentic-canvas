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
  createVisionProviders,
  runVisionChain,
  type VisionProvider,
  type VisionProviderOutput,
} from '../../canvas/visual/providers'

function combineVisionSignal(signal: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(45_000)
  return typeof AbortSignal.any === 'function' ? AbortSignal.any([timeout, signal]) : signal
}

function createVisionAbortError(signal: AbortSignal): Error {
  return signal.reason instanceof Error
    ? signal.reason
    : new DOMException('本轮已停止，参考图分析已取消', 'AbortError')
}

export function wrapProvidersWithSignal(
  providers: readonly VisionProvider[],
  signal: AbortSignal,
): VisionProvider[] {
  return providers.map((provider) => {
    if (provider.id === 'remote-vlm' && provider.kind === 'remote') {
      return {
        id: provider.id,
        kind: provider.kind,
        async analyze(imageUrl: string): Promise<VisionProviderOutput> {
          if (signal.aborted) throw createVisionAbortError(signal)
          const response = await fetch('/api/vision', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ imageUrl }),
            signal: combineVisionSignal(signal),
          })
          const payload = (await response
            .json()
            .catch(() => ({}))) as Partial<VisionProviderOutput> & {
            error?: string
          }
          if (!response.ok || payload.artDirection === undefined) {
            throw new Error(payload.error ?? `VLM 分析失败(HTTP ${response.status})`)
          }
          return {
            provider: payload.provider ?? provider.id,
            artDirection: payload.artDirection,
            ...(payload.analysis === undefined ? {} : { analysis: payload.analysis }),
            ...(payload.caption === undefined ? {} : { caption: payload.caption }),
            ...(payload.confidence === undefined ? {} : { confidence: payload.confidence }),
            rationale: payload.rationale ?? ['remote VLM result'],
          }
        },
      }
    }
    return {
      id: provider.id,
      kind: provider.kind,
      async analyze(imageUrl: string): Promise<VisionProviderOutput> {
        if (signal.aborted) throw createVisionAbortError(signal)
        return raceWithSignal(provider.analyze(imageUrl), signal)
      },
    }
  })
}

function raceWithSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (signal === undefined) return promise
  if (signal.aborted) {
    return Promise.reject(
      signal.reason instanceof Error
        ? signal.reason
        : new DOMException('本轮已停止，参考图分析已取消', 'AbortError'),
    )
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(
        signal.reason instanceof Error
          ? signal.reason
          : new DOMException('本轮已停止，参考图分析已取消', 'AbortError'),
      )
    }
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      },
    )
  })
}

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
    if (ctx.signal?.aborted) {
      return {
        ok: false,
        toolName: analyzeReferenceTool.name,
        callId: call.callId,
        code: 'execution_failed',
        message: '本轮已停止，参考图分析已取消',
      }
    }
    const validated = validateImageUrl(call)
    if (typeof validated !== 'string') return validated
    const imageUrl = validated
    try {
      const baseProviders = createVisionProviders()
      const providers =
        ctx.signal === undefined
          ? baseProviders
          : wrapProvidersWithSignal(baseProviders, ctx.signal)
      const result = await raceWithSignal(runVisionChain(providers, imageUrl), ctx.signal)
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
        message: ctx.signal?.aborted
          ? '本轮已停止，参考图分析已取消'
          : error instanceof Error
            ? error.message
            : String(error),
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
