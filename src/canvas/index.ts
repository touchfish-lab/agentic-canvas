/**
 * src/canvas —— 成员 A 线: 画布引擎与协同通道
 *
 * 承载内容:
 * - store: headless Zustand 归因事务 Store (任务 2.3, 5.1~5.4)
 * - invariants: 结构不变量校验器 (任务 5.3)
 * - errors: 画布异常体系
 * - persistence: 刷新恢复与自动保存装配 (任务 5.3, M1-G)
 * - renderer: SVG 渲染与订阅 hook (任务 5.4, 6.1)
 * - interactions: 用户创建入口的事务构造与组件 (任务 6.3)
 * - M2/M3 预留: interactions 完整手势、collab/
 */

export * from './store'
export * from './invariants'
export * from './errors'
export * from './persistence'
export * from './attribution'
export * from './auditTrail'
export * from './collab'
export * from './export'
export * from './renderer/useCanvasSnapshot'
export * from './renderer/CanvasView'
export * from './interactions/userTransactions'
export * from './interactions/Toolbar'
export * from './interactions/InlineTextEditor'
