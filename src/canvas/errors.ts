/**
 * 画布 Store 错误类型定义
 */

/** 画布 Store 基础异常类 */
export class CanvasStoreError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CanvasStoreError'
  }
}

/** 事务归因校验失败异常 (5.1, D9) */
export class StoreAttributionError extends CanvasStoreError {
  constructor(message: string) {
    super(message)
    this.name = 'StoreAttributionError'
  }
}

/** 画布结构不变量破坏异常 (5.3, D8) */
export class StoreInvariantError extends CanvasStoreError {
  constructor(message: string) {
    super(message)
    this.name = 'StoreInvariantError'
  }
}

/** 单个操作执行异常 (5.2) */
export class StoreOperationError extends CanvasStoreError {
  constructor(message: string) {
    super(message)
    this.name = 'StoreOperationError'
  }
}
