# 设计说明：boost-core-branch-coverage

- 仅扩展既有测试文件 `src/server/__tests__/provider-config.test.ts` 与 `src/agent/harness/__tests__/middleware-steering-guards.test.ts`，确保零生产源码变更与零外部网络依赖；
- 所有外部 HTTP 请求均使用注入的 `fetchImpl` mock，所有配置文件均写入临时目录并在 `afterEach` 中清理；
- 验证目标：`middleware.ts` 分支覆盖率 100%、`provider-config.ts` 分支覆盖率 >= 85%，`npm run test:gaps` 保持 8/8 定向变异探针全击杀。
