## 1. 共享契约与规格

- [x] 1.1 在 `src/shared/agent-runtime.ts` 的 `AgentEvent` 联合类型中新增 `tool-call-args-delta` 事件定义
- [x] 1.2 确认全部 `AgentEvent` 消费方（Harness、Runtime、Server、Tests）在严格类型检查下兼容新事件且行为不变
- [x] 1.3 补充契约测试 `src/agent/harness/__tests__/tool-call-args-delta-contract.test.ts`，覆盖时序/拼接/episode 不变量、未收齐前零执行零写库、以及旧 `switch` 消费方安全忽略
- [x] 1.4 运行本地与 CI 全量门禁（`lint`、`format:check`、`typecheck`、`npm test`、`build`、`build:server`、`eval:mock`、`test:matrix`、`test:e2e`、`openspec validate --all --strict`）
