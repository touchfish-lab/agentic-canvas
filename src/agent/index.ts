// src/agent —— 成员 B 线:Agent Runtime 与对话面板。
// 已落地:Mock Agent Runtime(M1 任务 3.2~3.3)、对话面板骨架(M1 任务 3.4、4.1~4.4);
// 统一接口契约见 src/shared/agent-runtime.ts(M0 任务 4.1~4.3)。
// M2 已落地:AgentHarness、AgentSession、ContextBuilder、per-canvas session;待落地:真实 provider 与 compaction。

export * from './panel'
export * from './runtime'
export * from './harness'
export * from './session'
export * from './context'
export * from './search'
