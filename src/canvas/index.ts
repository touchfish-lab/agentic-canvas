/**
 * src/canvas —— 成员 A 线: 画布引擎与协同通道
 *
 * 承载内容:
 * - store: headless Zustand 归因事务 Store (任务 2.3, 5.1~5.4)
 * - invariants: 结构不变量校验器 (任务 5.3)
 * - errors: 画布异常体系
 * - M1/M2 预留: renderer/, interactions/, persistence.ts, collab/
 */

export * from './store'
export * from './invariants'
export * from './errors'
