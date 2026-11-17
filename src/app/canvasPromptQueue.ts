/** 画布 composer 的待发送 prompt 队列:按 canvasId 持久化,刷新后不丢。 */

import type { AgentImage } from '../shared/agent-runtime'

export interface CanvasPrompt {
  readonly id: number
  readonly text: string
  readonly images?: readonly AgentImage[]
}

export const CANVAS_PROMPT_STORAGE_PREFIX = 'ac::canvas::prompts::v1::'

function key(canvasId: string): string {
  return `${CANVAS_PROMPT_STORAGE_PREFIX}${canvasId}`
}

function isPrompt(value: unknown): value is CanvasPrompt {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  if (typeof record.id !== 'number' || typeof record.text !== 'string') return false
  if (record.images === undefined) return true
  return (
    Array.isArray(record.images) &&
    record.images.every(
      (image) =>
        typeof image === 'object' &&
        image !== null &&
        typeof (image as { mediaType?: unknown }).mediaType === 'string' &&
        typeof (image as { data?: unknown }).data === 'string',
    )
  )
}

export function loadCanvasPromptQueue(
  canvasId: string,
  storage: Storage = window.localStorage,
): readonly CanvasPrompt[] {
  try {
    const raw = storage.getItem(key(canvasId))
    if (raw === null) return []
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? parsed.filter(isPrompt).slice(-8) : []
  } catch {
    return []
  }
}

export function saveCanvasPromptQueue(
  canvasId: string,
  prompts: readonly CanvasPrompt[],
  storage: Storage = window.localStorage,
): void {
  try {
    if (prompts.length === 0) storage.removeItem(key(canvasId))
    else storage.setItem(key(canvasId), JSON.stringify(prompts.slice(-8)))
  } catch {
    // 配额/隐私模式:队列丢失不影响当前页面内的发送
  }
}

export function clearCanvasPromptQueue(
  canvasId: string,
  storage: Storage = window.localStorage,
): void {
  try {
    storage.removeItem(key(canvasId))
  } catch {
    // ignore
  }
}

export function consumeFirstCanvasPrompt(
  prompts: readonly CanvasPrompt[],
): readonly CanvasPrompt[] {
  return prompts.slice(1)
}
