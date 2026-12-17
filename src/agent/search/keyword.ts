/** 关键词元素检索器:精确多词 AND 匹配 + 语义回退分词相关性匹配。 */

import { decodeHtmlEntities } from '../../canvas/layout/measure'
import type { CanvasElement } from '../../shared/element'
import type { CanvasElementSearcher, ElementSearchMatch, ElementSearchResponse } from './types'

export interface ExtractedElementText {
  readonly text: string
  readonly snippet: string
  readonly kind?: string
  readonly searchDocument: string
}

const DEFAULT_LIMIT = 8

/** 提取单个画布元素的可读文本、摘要与检索文档。 */
export function extractSearchableElementText(element: CanvasElement): ExtractedElementText {
  const text = decodeHtmlEntities('text' in element ? (element.text ?? '') : '')
  switch (element.type) {
    case 'text':
    case 'shape':
      return {
        text,
        snippet: text.slice(0, 160),
        kind: element.type,
        searchDocument: `${element.type} ${text} ${element.id}`,
      }
    case 'connector':
      return {
        text,
        snippet: 'connector',
        kind: 'connector',
        searchDocument: `connector ${text} ${element.fromId} ${element.toId} ${element.id}`,
      }
    case 'image':
      return {
        text: element.alt ?? '图片',
        snippet: element.src.slice(0, 120),
        kind: 'image',
        searchDocument: `image ${element.alt ?? '图片'} ${element.src.slice(0, 160)} ${element.id}`,
      }
    case 'scene': {
      const specJson = JSON.stringify(element.spec)
      return {
        text: element.title,
        snippet: `${element.template} · ${specJson.slice(0, 160)}`,
        kind: element.template,
        searchDocument: `${element.template} ${element.title} ${specJson.slice(0, 1800)} ${element.id}`,
      }
    }
  }
}

function matchExactTokens(
  element: CanvasElement,
  tokens: readonly string[],
): ElementSearchMatch | undefined {
  const { text, snippet, kind } = extractSearchableElementText(element)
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

/** 提取空白词项与中文双字片段,用于离线回退与混合检索的模糊相关性打分。 */
function buildRelaxedTerms(query: string): string[] {
  const words = query
    .toLowerCase()
    .split(/\s+/)
    .map((word) => word.trim())
    .filter((word) => word !== '')
  const terms = new Set<string>(words)
  for (const word of words) {
    const cjkSegments = word.match(/[\u4e00-\u9fff]{2,}/g) ?? []
    for (const seg of cjkSegments) {
      const chars = Array.from(seg)
      for (let index = 0; index <= chars.length - 2; index += 1) {
        terms.add(`${chars[index]}${chars[index + 1]}`)
      }
    }
  }
  return [...terms]
}

export function searchByKeyword(
  elements: readonly CanvasElement[],
  query: string,
  limit = DEFAULT_LIMIT,
): ElementSearchResponse {
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean)
  const matches: ElementSearchMatch[] = []
  if (tokens.length > 0) {
    for (const element of elements) {
      const match = matchExactTokens(element, tokens)
      if (match !== undefined) matches.push(match)
    }
  }
  matches.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
  return {
    query,
    mode: 'keyword',
    effectiveProvider: 'keyword',
    total: matches.length,
    matches: matches.slice(0, limit),
  }
}

export function searchByRelaxedTokens(
  elements: readonly CanvasElement[],
  query: string,
  limit = DEFAULT_LIMIT,
  options?: { readonly mode?: 'keyword' | 'semantic' | 'hybrid'; readonly degradedReason?: string },
): ElementSearchResponse {
  const exact = searchByKeyword(elements, query, elements.length || limit)
  const exactMap = new Map(exact.matches.map((match) => [match.id, match.score]))
  const terms = buildRelaxedTerms(query)
  const matches: ElementSearchMatch[] = []

  for (const element of elements) {
    const { text, snippet, kind, searchDocument } = extractSearchableElementText(element)
    const docLower = searchDocument.toLowerCase()
    const textLower = text.toLowerCase()
    let hitTerms = 0
    let titleBonus = 0
    for (const term of terms) {
      if (docLower.includes(term)) {
        hitTerms += 1
        if (textLower.includes(term)) titleBonus += 0.25
      }
    }
    const exactScore = exactMap.get(element.id) ?? 0
    if (exactScore === 0 && hitTerms === 0) continue
    const coverage = terms.length === 0 ? 0 : hitTerms / terms.length
    const score = Number((exactScore * 2 + coverage + titleBonus).toFixed(4))
    matches.push({
      id: element.id,
      type: element.type,
      ...(kind === undefined ? {} : { kind }),
      text: text.slice(0, 120),
      snippet,
      score,
    })
  }

  matches.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
  return {
    query,
    mode: options?.mode ?? 'keyword',
    effectiveProvider: 'keyword',
    ...(options?.degradedReason === undefined ? {} : { degradedReason: options.degradedReason }),
    total: matches.length,
    matches: matches.slice(0, limit),
  }
}

export function createKeywordElementSearcher(): CanvasElementSearcher {
  return {
    mode: 'keyword',
    async search(elements, request) {
      return searchByKeyword(elements, request.query, request.limit ?? DEFAULT_LIMIT)
    },
  }
}
