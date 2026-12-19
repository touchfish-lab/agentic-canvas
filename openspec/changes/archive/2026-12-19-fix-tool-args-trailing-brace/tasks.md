## 1. 规格与核心修复

- [x] 1.1 创建并严格校验 OpenSpec 变更 `fix-tool-args-trailing-brace`
- [x] 1.2 扩展 `src/agent/runtime/providers/arguments.ts`，支持仅尾部多余闭合大括号的安全剥离与解析

## 2. 测试与全量验证

- [x] 2.1 新增 `src/agent/runtime/providers/__tests__/arguments.test.ts` 并扩展 `adapters.test.ts` 流式用例
- [x] 2.2 通过本地全量 CI 门禁与 OpenSpec 严格校验
