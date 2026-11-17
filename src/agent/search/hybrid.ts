/** 可插拔混合检索器:统一调度 keyword / semantic / hybrid 与离线回退。 */

import type { CanvasElement } from '../../shared/element'
import { createKeywordElementSearcher, searchByRelaxedTokens } from './keyword'
import {
  EmbeddingUnavailableError,
  createHttpEmbeddingProvider,
  createSemanticElementSearcher,
} from './semantic'
import type {
  CanvasElementSearcher,
  ElementSearchMatch,
  EmbeddingProvider,
  SearchMode,
} from './types'

const DEFAULT_LIMIT = 8
const DEFAULT_SEMANTIC_WEIGHT = 0.65
const DEFAULT_KEYWORD_WEIGHT = 0.35

export interface HybridSearcherOptions {
  readonly defaultMode?: SearchMode
  readonly embeddingProvider?: EmbeddingProvider
  readonly semanticWeight?: number
  readonly keywordWeight?: number
  readonly cacheLimit?: number
  readonly minSimilarity?: number
}

export function createHybridElementSearcher(
  options: HybridSearcherOptions = {},
): CanvasElementSearcher {
  const defaultMode = options.defaultMode ?? 'keyword'
  const semanticWeight = options.semanticWeight ?? DEFAULT_SEMANTIC_WEIGHT
  const keywordWeight = options.keywordWeight ?? DEFAULT_KEYWORD_WEIGHT
  const keywordSearcher = createKeywordElementSearcher()
  const embeddingProvider = options.embeddingProvider ?? createHttpEmbeddingProvider()
  const semanticSearcher = createSemanticElementSearcher(embeddingProvider, {
    cacheLimit: options.cacheLimit,
    minSimilarity: options.minSimilarity,
  })

  return {
    mode: defaultMode,
    async search(elements: readonly CanvasElement[], request, signal) {
      const mode = request.mode ?? defaultMode
      const limit = request.limit ?? DEFAULT_LIMIT

      if (mode === 'keyword') {
        return keywordSearcher.search(elements, { ...request, mode: 'keyword', limit }, signal)
      }

      if (mode === 'semantic') {
        try {
          return await semanticSearcher.search(
            elements,
            { ...request, mode: 'semantic', limit },
            signal,
          )
        } catch (error) {
          if (error instanceof EmbeddingUnavailableError) {
            return searchByRelaxedTokens(elements, request.query, limit, {
              mode: 'semantic',
              degradedReason: error.message,
            })
          }
          throw error
        }
      }

      const relaxed = searchByRelaxedTokens(
        elements,
        request.query,
        Math.max(elements.length, limit),
        { mode: 'hybrid' },
      )

      let semanticResult
      try {
        semanticResult = await semanticSearcher.search(
          elements,
          { ...request, mode: 'semantic', limit: Math.max(elements.length, limit) },
          signal,
        )
      } catch (error) {
        if (error instanceof EmbeddingUnavailableError) {
          return {
            query: request.query,
            mode: 'hybrid',
            effectiveProvider: 'keyword',
            degradedReason: error.message,
            total: relaxed.total,
            matches: relaxed.matches.slice(0, limit),
          }
        }
        throw error
      }

      const keywordById = new Map(relaxed.matches.map((match) => [match.id, match]))
      const semanticById = new Map(semanticResult.matches.map((match) => [match.id, match]))
      const maxKeywordScore = Math.max(1, ...relaxed.matches.map((match) => match.score))

      const mergedIds = new Set<string>([...keywordById.keys(), ...semanticById.keys()])
      const merged: ElementSearchMatch[] = []
      for (const id of mergedIds) {
        const kw = keywordById.get(id)
        const sem = semanticById.get(id)
        const base = kw ?? sem
        if (base === undefined) continue
        const normalizedKw = kw === undefined ? 0 : Math.min(1, kw.score / maxKeywordScore)
        const normalizedSem = sem === undefined ? 0 : Math.max(0, Math.min(1, sem.score))
        const fusedScore = Number(
          (semanticWeight * normalizedSem + keywordWeight * normalizedKw).toFixed(4),
        )
        if (fusedScore <= 0) continue
        merged.push({
          id: base.id,
          type: base.type,
          ...(base.kind === undefined ? {} : { kind: base.kind }),
          text: base.text,
          snippet: base.snippet,
          score: fusedScore,
        })
      }

      merged.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
      return {
        query: request.query,
        mode: 'hybrid',
        effectiveProvider: 'hybrid',
        total: merged.length,
        matches: merged.slice(0, limit),
      }
    },
  }
}
