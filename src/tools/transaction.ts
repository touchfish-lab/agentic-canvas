/**
 * 归因事务格式(D1/D14)
 *
 * 已与成员 A 任务 2.2 对齐,类型权威源自 src/shared/transaction.ts。
 * 保留本文件以保证对已有模块和测试的无缝兼容。
 */

export type {
  HlcTimestamp,
  CanvasOperation,
  AttributedTransaction,
  AttributionValidationResult,
} from '../shared/transaction'

export {
  createHlc,
  nextHlcLocal,
  nextHlcRemote,
  compareHlc,
  compareTransactionOrder,
  validateTransactionAttribution,
} from '../shared/transaction'
