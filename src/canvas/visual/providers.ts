/**
 * 参考图视觉识别 provider 链。
 *
 * 架构目标:VLM 只是插件,不是 analyze_reference 的硬依赖。
 * 顺序:远程 VLM(可选) → 本地像素 heuristic → 明确失败。
 */

import type { EditorialArtDirection } from '../layout/types'
import {
  analyzeReferencePixels,
  decodeReferencePixels,
  suggestReferenceDirection,
  type ReferenceAnalysis,
} from './reference'

export interface VisionProviderOutput {
  readonly provider: string
  readonly artDirection: EditorialArtDirection
  readonly analysis?: ReferenceAnalysis
  readonly caption?: string
  readonly confidence?: number
  readonly rationale: readonly string[]
}

export interface VisionProvider {
  readonly id: string
  readonly kind: 'remote' | 'local'
  analyze(imageUrl: string): Promise<VisionProviderOutput>
}

export interface VisionProviderError {
  readonly provider: string
  readonly error: string
}

export interface VisionChainResult extends VisionProviderOutput {
  readonly attempts: readonly VisionProviderError[]
}

export async function runVisionChain(
  providers: readonly VisionProvider[],
  imageUrl: string,
): Promise<VisionChainResult> {
  const attempts: VisionProviderError[] = []
  for (const provider of providers) {
    try {
      const result = await provider.analyze(imageUrl)
      return { ...result, attempts }
    } catch (error) {
      attempts.push({
        provider: provider.id,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }
  throw new Error(
    attempts.length === 0
      ? '没有可用的视觉 provider'
      : `所有视觉 provider 都失败:${attempts.map((item) => `${item.provider}: ${item.error}`).join('; ')}`,
  )
}

export class RemoteVisionProvider implements VisionProvider {
  readonly id = 'remote-vlm'
  readonly kind = 'remote' as const

  async analyze(imageUrl: string): Promise<VisionProviderOutput> {
    const response = await fetch('/api/vision', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ imageUrl }),
      signal: AbortSignal.timeout(45_000),
    })
    const payload = (await response.json().catch(() => ({}))) as {
      provider?: string
      artDirection?: EditorialArtDirection
      analysis?: ReferenceAnalysis
      caption?: string
      confidence?: number
      rationale?: string[]
      error?: string
    }
    if (!response.ok || payload.artDirection === undefined) {
      throw new Error(payload.error ?? `VLM 分析失败(HTTP ${response.status})`)
    }
    return {
      provider: payload.provider ?? this.id,
      artDirection: payload.artDirection,
      ...(payload.analysis === undefined ? {} : { analysis: payload.analysis }),
      ...(payload.caption === undefined ? {} : { caption: payload.caption }),
      ...(payload.confidence === undefined ? {} : { confidence: payload.confidence }),
      rationale: payload.rationale ?? ['remote VLM result'],
    }
  }
}

export class HeuristicVisionProvider implements VisionProvider {
  readonly id = 'local-heuristic'
  readonly kind = 'local' as const

  async analyze(imageUrl: string): Promise<VisionProviderOutput> {
    const { pixels, width, height } = await decodeReferencePixels(imageUrl)
    const analysis = analyzeReferencePixels(pixels, width, height)
    const direction = suggestReferenceDirection(analysis)
    return {
      provider: this.id,
      artDirection: direction.artDirection,
      analysis,
      rationale: direction.rationale,
    }
  }
}

/** 默认顺序:先尝试远程 VLM,再降级到本地 heuristic。 */
export function createVisionProviders(): VisionProvider[] {
  return [new RemoteVisionProvider(), new HeuristicVisionProvider()]
}
