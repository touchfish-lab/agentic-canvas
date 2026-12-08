## ADDED Requirements

### Requirement: 供应商配置中心与 Harness 中间件核心安全分支须具备高覆盖率单元验证
`src/server/provider-config.ts` 的 SSRF/CSRF/配置恢复/上游诊断/子服务隔离分支与 `src/agent/harness/middleware.ts` 的插件瀑布流及批量删除过滤分支 MUST 由确定性离线单元测试覆盖，`middleware.ts` 分支覆盖率达到 `100%`，`provider-config.ts` 分支覆盖率不低于 `85%`。

#### Scenario: 运行 test:gaps 验证覆盖率与 8 项定向变异探针
- **WHEN** 在本地或 CI 运行 `npm run test:gaps`
- **THEN** `src/agent/harness/middleware.ts` 分支覆盖率为 `100.0%`，`src/server/provider-config.ts` 分支覆盖率不低于 `85.0%`，且 8/8 定向变异探针全部击杀
