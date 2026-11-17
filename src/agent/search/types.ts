/** 可插拔元素检索接口类型定义(B5 · 组 2 挑战项)。 */

import type { CanvasElement } from '../../shared/element'

export type SearchMode = 'keyword' | 'semantic' | 'hybrid'

export type EffectiveSearchProvider = 'keyword' | 'embedding' | 'hybrid'

export interface ElementSearchMatch {
  readonly id: string
  readonly type: CanvasElement['type']
  readonly kind?: string
  readonly text: string
  readonly snippet: string
  readonly score: number
}

export interface ElementSearchRequest {
  readonly query: string
  readonly limit?: number
  readonly mode?: SearchMode
}

export interface ElementSearchResponse {
  readonly query: string
  readonly mode: SearchMode
  readonly effectiveProvider: EffectiveSearchProvider
  readonly degradedReason?: string
  readonly total: number
  readonly matches: readonly ElementSearchMatch[]
}

export interface EmbeddingProvider {
  readonly id: string
  readonly model: string
  embed(texts: readonly string[], signal?: AbortSignal): Promise<readonly (readonly number[])[]>
}

export interface CanvasElementSearcher {
  readonly mode: SearchMode
  search(
    elements: readonly CanvasElement[],
    request: ElementSearchRequest,
    signal?: AbortSignal,
  ): Promise<ElementSearchResponse>
}
