## 1. OpenSpec 变更与架构设计
- [x] 1.1 创建 `sqlite-database-support` 提案、设计与规格文档

## 2. SQLite 基础设施与 OOP Repository 层
- [x] 2.1 实现 `SqliteDatabaseManager` 连接管理、Schema v1 DDL 与幂等迁移，附单元测试
- [x] 2.2 实现 `BaseRepository` 及 `CanvasSessionRepository`、`TransactionRepository`、`AgentEventRepository`、`LlmCacheRepository`，附单元测试

## 3. 领域服务与 HTTP 持久化接口
- [x] 3.1 实现 `PersistenceService`（含结构不变量校验）与 `handlePersistenceApi`，附边界集成测试
- [x] 3.2 在 `src/server/index.ts`、`vite.config.ts`、`.env.example` 与 `playwright.config.ts` 挂载持久化路由与环境隔离

## 4. 前端同步与 LLM 缓存接入
- [x] 4.1 实现 `src/app/remotePersistence.ts` 并接入 `App.tsx` 与 `AgentSession`，附同步与离线降级测试
- [x] 4.2 将 `LlmCacheRepository` 接入 `provider-proxy.ts`（`ENABLE_LLM_CACHE` + `X-Agentic-Cache`）并补充测试与文档
- [x] 4.3 完成远程 `main@origin`（#191/#154/#159/#193）变基与 `AGENTIC_DB_AUTO_HYDRATE` E2E 隔离适配
- [x] 4.4 补充 `Dockerfile` / `docker-compose.yml`、UML 2.x 建模、16 章课程实验报告与团队贡献模板
- [x] 4.5 运行全量静态检查、单测、无头评测、构建、69/69 矩阵覆盖与 OpenSpec 严格校验
- [x] 4.6 安装 Playwright Chromium 浏览器并运行真机端到端回归（`npx playwright install chromium && npm run test:e2e`）
