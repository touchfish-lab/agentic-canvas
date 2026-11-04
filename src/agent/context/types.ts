/** M2 画布上下文:只包含模型需要的结构化信息,不直接暴露完整文档。 */

import type { CanvasElement } from '../../shared/element'

export interface ContextElement {
  readonly id: string
  readonly type: CanvasElement['type']
  readonly kind?: string
  readonly text: string
  readonly position: { readonly x: number; readonly y: number }
  readonly size: { readonly width: number; readonly height: number }
}

export interface CanvasSummary {
  readonly total: number
  readonly text: number
  readonly shape: number
  readonly connector: number
  readonly bounds: {
    readonly x: number
    readonly y: number
    readonly width: number
    readonly height: number
  } | null
}

/** 用户手动画布变更摘要;Agent 变更走 session tool history。 */
export interface HistorySummary {
  readonly episode: string
  readonly origin: 'user' | 'agent'
  readonly actorId: string
  readonly operationCount: number
  readonly elementIds: readonly string[]
}

export interface CanvasContext {
  readonly summary: CanvasSummary
  readonly selected: readonly ContextElement[]
  readonly nearby: readonly ContextElement[]
  /** 大画布元素目录:让模型能按真实 ID 修改,而不是重复创建 */
  readonly elementIndex: readonly ContextElement[]
  readonly history: readonly HistorySummary[]
  /** 供调试/预算观测:估算的 JSON 字符数 */
  readonly estimatedChars: number
}

/** 一次 step 使用的 context 快照:记录进 session,也是 provider 的实际 system 文本来源。 */
export interface ContextSnapshot {
  readonly text: string
  readonly hash: string
  readonly selectedIds: readonly string[]
  readonly elementCount: number
  readonly estimatedChars: number
  readonly estimatedTokens: number
}
