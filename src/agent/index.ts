// src/agent —— 成员 B 线:Agent Runtime 与检索。
// 已落地:Mock Agent Runtime(M1 任务 3.2~3.3);统一接口契约见 src/shared/agent-runtime.ts(M0 任务 4.1~4.3)。
// 待落地:openai-compatible / anthropic 真实 provider(M2)、context/(B2 上下文构建)、panel/(对话面板,M1 第 4 节)、search/。

export * from './runtime'
