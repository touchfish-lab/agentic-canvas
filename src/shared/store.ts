/**
 * 画布 Store 接口定义(任务 2.3, D9, D12, D13)
 *
 * 规范依据: openspec/changes/m0-foundation/specs/canvas-store/spec.md
 * 设计依据: openspec/changes/m0-foundation/design.md (D9, D12, D13)
 * 职责归属: 成员 A (画布引擎与协同通道)
 *
 * 核心约束:
 * 1. 唯一写路径: store 状态仅通过 applyTransaction 批量事务 API 写入 (D9)
 * 2. 快照读取: getSnapshot 同步返回不可变快照 (5.4)
 * 3. 事件订阅: subscribe 订阅变更事件 (5.4)
 * 4. 瞬态状态: highlight / focus 用于面板引用定位高亮, 不进入持久化 (D13)
 * 5. 跨线兼容: apply 方法直接兼容成员 C ToolStorePort 写入端口
 */

import type { CanvasDocument } from './element.js'
import type { AttributedTransaction } from './transaction.js'

/** 画布 Store 状态快照 (不可变对象) */
export interface CanvasStoreSnapshot {
  /** 当前画布文档实体 */
  readonly document: CanvasDocument
  /** 用户选中的元素 ID 列表 */
  readonly selectedIds: readonly string[]
  /** 瞬态状态: 高亮元素 ID 列表 (对话面板引用高亮, D13) */
  readonly highlightedIds: readonly string[]
  /** 瞬态状态: 聚焦元素 ID (对话面板定位聚焦, D13) */
  readonly focusedId: string | null
  /** 事务流历史记录 */
  readonly transactions: readonly AttributedTransaction[]
}

/** reset 的可选行为开关 */
export interface CanvasResetOptions {
  readonly keepTransactions?: boolean
}

/** Store 变更事件类型 */
export type CanvasStoreEventType = 'transaction_applied' | 'transient_changed' | 'reset'

/** Store 事件对象 */
export interface CanvasStoreEvent {
  readonly type: CanvasStoreEventType
  readonly snapshot: CanvasStoreSnapshot
  readonly transaction?: AttributedTransaction
  readonly timestamp: number
}

/** 事件监听器签名 */
export type CanvasStoreListener = (snapshot: CanvasStoreSnapshot, event: CanvasStoreEvent) => void

/** 事务提交执行结果 */
export interface TransactionApplyResult {
  readonly transactionId: string
  /** 被该事务新增、修改或删除的元素 ID (包含级联受影响的 connector, D13) */
  readonly affectedIds: readonly string[]
}

/**
 * 画布 Store 核心接口 (成员 A 提供, 供前端渲染、交互以及成员 C/B 工具调用)
 */
export interface CanvasStore {
  /**
   * 同步读取当前画布状态不可变快照 (5.4)
   */
  getSnapshot(): CanvasStoreSnapshot

  /**
   * 获取当前画布文档
   */
  getDocument(): CanvasDocument

  /**
   * 提交归因事务并原子应用 (5.1~5.3, D9)
   * 必须校验必填归因字段与结构不变量, 任一失败整体回滚
   * @throws {StoreAttributionError} 当归因字段缺失或非法时
   * @throws {StoreInvariantError} 当违反结构不变量(悬挂引用等)时
   * @throws {StoreOperationError} 当操作本身失败时(重复ID、不存在的目标等)
   */
  applyTransaction(tx: AttributedTransaction): TransactionApplyResult

  /**
   * 兼容成员 C ToolStorePort 接口 (D9)
   * 返回 { transactionId: string }
   */
  apply(tx: AttributedTransaction): { transactionId: string }

  /**
   * 订阅状态变更事件 (5.4)
   * @returns 取消订阅的销毁函数
   */
  subscribe(listener: CanvasStoreListener): () => void

  /**
   * 设置瞬态高亮元素集合 (D13: 面板引用定位高亮, 不入持久化)
   */
  setHighlight(ids: readonly string[]): void

  /**
   * 设置瞬态聚焦元素 (D13)
   */
  setFocus(id: string | null): void

  /**
   * 设置用户选中元素集合
   */
  setSelection(ids: readonly string[]): void

  /**
   * 清理高亮与聚焦等瞬态状态
   */
  clearTransientStates(): void

  /**
   * 重置画布状态 (用于新建、清空或加载备份)
   *
   * options.keepTransactions: 撤销/重做恢复文档时保留 transactions 历史,
   * 否则 Agent 上下文中的事务记录会被一次 Ctrl+Z 清空。
   */
  reset(doc?: CanvasDocument, options?: CanvasResetOptions): void
}
