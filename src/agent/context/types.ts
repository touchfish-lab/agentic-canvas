/** M2 画布上下文:只包含模型需要的结构化信息,不直接暴露完整文档。 */

import type { CanvasElement } from '../../shared/element'

export interface ContextElement {
  readonly id: string
  readonly type: CanvasElement['type']
  readonly kind?: string
  /** scene 元素持久化的 SceneSpec;其他元素不输出 */
  readonly spec?: Readonly<Record<string, unknown>>
  /** connector 的两个端点:缺了它模型只能看到一条 position/size 都是投影盒的线 */
  readonly from?: string
  readonly to?: string
  readonly text: string
  readonly position: { readonly x: number; readonly y: number }
  readonly size: { readonly width: number; readonly height: number }
}

export interface CanvasSummary {
  /** 唯一时序场景的追加入口，避免完整 spec 被上下文预算裁剪后失去场景 ID。 */
  readonly sequence?: {
    readonly sceneId: string
    readonly participants: readonly string[]
    readonly messageCount: number
  }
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

/** 用户手动画布变更摘要(区分本地用户与远程协作者);Agent 变更走 session tool history。 */
export interface HistorySummary {
  readonly episode: string
  readonly origin: 'user' | 'agent'
  readonly actorId: string
  readonly actorRole?: 'local-user' | 'remote-user'
  readonly actorLabel?: string
  readonly operationCount: number
  readonly elementIds: readonly string[]
  readonly actions?: readonly string[]
}

export interface CanvasContext {
  readonly summary: CanvasSummary
  readonly selected: readonly ContextElement[]
  /** 用户通过 @ 显式点名提及的元素（与 selected 同级保留，不受预算裁剪） */
  readonly mentioned?: readonly ContextElement[]
  readonly nearby: readonly ContextElement[]
  /** 大画布元素目录:让模型能按真实 ID 修改,而不是重复创建 */
  readonly elementIndex: readonly ContextElement[]
  readonly history: readonly HistorySummary[]
  /** 预算不足时未能进入上下文的元素数:让模型知道目录不完整 */
  readonly omitted: number
  /** 供调试/预算观测:渲染后 system 文本的字符数(含身份说明) */
  readonly estimatedChars: number
}

/** 一次 step 使用的 context 快照:记录进 session,也是 provider 的实际 system 文本来源。 */
export interface ContextSnapshot {
  readonly text: string
  readonly hash: string
  readonly selectedIds: readonly string[]
  readonly mentionedIds?: readonly string[]
  readonly elementCount: number
  readonly estimatedChars: number
  readonly estimatedTokens: number
}
