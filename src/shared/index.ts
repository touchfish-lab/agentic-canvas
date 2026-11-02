/**
 * src/shared —— 公共类型与常量(三人共管, 改动需三人同意并以小 PR 合入)
 *
 * 承载内容:
 * - 画布数据模型: CanvasElement, CanvasDocument, schemaVersion (任务 2.1, 2.4, 成员 A)
 * - 归因事务与 HLC 时钟: AttributedTransaction, CanvasOperation, HlcTimestamp (任务 2.2, 成员 A)
 * - Store 核心接口: CanvasStore, CanvasStoreSnapshot, CanvasStoreEvent (任务 2.3, 成员 A)
 * - 分键持久化命名空间服务: NamespaceStorageService (D6, D12, 成员 A)
 * - 几何算法库: BoundingBox、包围盒求交、最近邻、connector 端点计算 (任务 6.2, A7, 成员 A)
 * - 工具调用协议与执行上下文: ToolCall, ToolStorePort (tool-protocol, M1-B 上移, 成员 C)
 * - Agent Runtime 接口: AgentRuntime, AgentEvent, MockScript, ToolRegistryFacade (agent-runtime, 任务 4.1~4.3, 成员 B)
 * 注意: 本目录相对导入必须带 .js 扩展名 —— src/shared 同时被
 * tsconfig.server.json(nodenext 解析)检查。
 */

export * from './element.js'
export * from './transaction.js'
export * from './store.js'
export * from './persistence.js'
export * from './geometry.js'
export * from './tool-protocol.js'
export * from './agent-runtime.js'
