/** 生成可记录、可回放的 context snapshot。 */

import type { CanvasStore } from '../../shared/store'
import { estimateTokens } from './tokens'
import { buildCanvasContext, type BuildContextOptions } from './build'
import { renderCanvasContext } from './render'
import type { ContextSnapshot } from './types'

function hashText(text: string): string {
  let hash = 5381
  for (let index = 0; index < text.length; index += 1) {
    hash = ((hash << 5) + hash) ^ text.charCodeAt(index)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

export function createContextSnapshot(
  store: CanvasStore,
  options: BuildContextOptions = {},
): ContextSnapshot {
  const context = buildCanvasContext(store, options)
  const text = renderCanvasContext(context)
  return {
    text,
    hash: hashText(text),
    selectedIds: context.selected.map((element) => element.id),
    elementCount: context.summary.total,
    estimatedChars: text.length,
    estimatedTokens: estimateTokens(text),
  }
}
