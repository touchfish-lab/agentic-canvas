## 1. 规格与核心实现

- [x] 1.1 创建并严格校验 OpenSpec 变更 `replace-step-limit-with-turn-timeout`
- [x] 1.2 更新 `middleware.ts`、`types.ts`、`index.ts`、`harness.ts` 与面板接入：移除默认 12 步上限，新增默认 10 分钟单轮时长上限（`max_duration`）

## 2. 测试与全量验证

- [x] 2.1 在 `middleware-steering-guards.test.ts` 补充默认超 12 步通过、步间超时与阻塞请求超时单测
- [x] 2.2 通过本地全量 CI 门禁与 OpenSpec 严格校验
