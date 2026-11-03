// Agent Runtime 实现(M1-B:接口契约在 src/shared/agent-runtime.ts,实现按 provider 分文件)。
// 已落地:mock;待落地(M2):openai-compatible、anthropic。

export { createMockRuntimeProvider } from './mock'

export * from './providers'
