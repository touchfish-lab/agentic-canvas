/** 画布 composer 的待发送 prompt 队列:按 canvasId 持久化,刷新后不丢。 */

import type { AgentImage } from '../shared/agent-runtime'
import {
  type StorageWriteResult,
  getLocalStorageOrNull,
  writeLocalStorageEntry,
} from '../canvas/persistence'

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
  storage: Storage | null = getLocalStorageOrNull(),
): readonly CanvasPrompt[] {
  try {
    if (storage === null) return []
    const raw = storage.getItem(key(canvasId))
    if (raw === null) return []
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? parsed.filter(isPrompt).slice(-8) : []
  } catch {
    return []
  }
}

/**
 * 把待发送队列写入本地存储, 并带回成败结果(issue #159):
 * 队列丢失不影响当前页面内的发送, 但会如实告诉调用方。
 * @param storage 浏览器 Storage; 不传时用 window.localStorage, 访问不了按「本地存储不可用」上报
 */
export function saveCanvasPromptQueue(
  canvasId: string,
  prompts: readonly CanvasPrompt[],
  storage: Storage | null = getLocalStorageOrNull(),
): StorageWriteResult {
  // 空队列不占键: 删除该画布的队列键, 同样带回成败
  return writeLocalStorageEntry(
    storage,
    key(canvasId),
    prompts.length === 0 ? null : JSON.stringify(prompts.slice(-8)),
  )
}

export function clearCanvasPromptQueue(
  canvasId: string,
  storage: Storage | null = getLocalStorageOrNull(),
): void {
  try {
    storage?.removeItem(key(canvasId))
  } catch {
    // 忽略存储移除异常
  }
}

export function consumeFirstCanvasPrompt(
  prompts: readonly CanvasPrompt[],
): readonly CanvasPrompt[] {
  return prompts.slice(1)
}
