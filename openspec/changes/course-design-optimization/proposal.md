# Proposal: 软件工程课程设计全维度优化加固（OO 类化、SQLite 诊断与推理缓存闭环、工作台存储面板）

## Why

基于最新 `main` 主干（已合入 `#232` 数据库支持及 `#234`～`#256` 工作台演进）对照《软件工程》期末大作业纲要五大评分维度与六项技术底线进行全量审计后，存在以下待补齐的工程闭环与体验缺口：

1. **面向对象建模一致性（评分项 [1] 25%）**：服务端 HTTP 持久化路由、模型代理缓存、工具注册表与 5 类离线规则体检引擎仍包含过程式函数或闭包对象字面量，尚未完全提炼为具名类与策略接口；UML 2.x 文档中部分接口签名需与源码严格对齐。
2. **数据库诊断、冷启动恢复与 UI 可观测性（评分项 [2] 15%）**：
   - 清空浏览器 `localStorage` 或使用无痕窗口冷启动时，远端 SQLite 已持久化画布仅被追加至会话列表尾部而未自动激活上屏；
   - 「设置 → 存储」子页仍展示旧版“仅保存在浏览器本地存储”文案，缺乏 SQLite 连接状态、表记录统计、按会话关联明细与缓存管理界面。
3. **智能体流式缓存生效性与第三方网关搜索隔离（评分项 [3] 30%）**：
   - 本地开发/生产启动默认未开启 `ENABLE_LLM_CACHE`，且流式 SSE 录制缺少完成帧完整性守卫与耗时响应头，导致真实 UI 对话演示难以观测缓存加速成效；
   - `.env` 配置第三方 OpenAI 兼容网关（如腾讯 TokenHub）时，联网搜索配置隐式回退将非官方 `OPENAI_API_KEY` 发往 `api.deepseek.com` 触发 HTTP 401。
4. **容器一键部署与全套课程交付物同步（评分项 [4]/[5] 30%）**：`docker-compose.yml` 宿主机目录直挂在全新 Linux 环境会覆盖 `USER node` 写权限，且容器网桥 NAT 地址默认触发模型热配置 `403`；实验报告、UML 图表、汇报 PPTX 与路演脚本需与最新主干实测指标严格同步。

## What Changes

- **面向对象类族完善（零破坏兼容封装）**：
  - 服务端提炼 `PersistenceApiController`、`LlmCacheCoordinator`、`ProviderProxyController`、`Repository<TEntity, TKey>` 接口与 `PersistencePayloadValidator`；
  - 工具与规则层提炼 `DefaultToolRegistry`、`CanvasInspectionRule` 策略接口 + 5 个具体规则类 + `CanvasRuleEngine`、`EpisodeTempIdMapper`、`InMemoryToolStore`，并导出 `MockAgentRuntime`。
- **SQLite Schema v3 迁移与多表关联诊断 API**：
  - 新增 Migration v3（`llm_cache` 时间/过期索引与 `runtime_settings` 运行时配置表）；
  - 扩展 `GET /api/db/health` 返回引擎 `PRAGMA` 元数据、缓存命中率统计与跨三表 `LEFT JOIN` 会话明细；新增 `PUT /api/db/cache/config`（运行时热切换缓存开关）、`POST /api/db/cache/purge`（清理过期缓存）与 `DELETE /api/db/sessions`（单事务全清会话）。
- **流式 SSE 缓存完整性守卫与网关搜索密钥隔离**：
  - 非测试环境默认开启 SQLite LLM 缓存并支持运行时热开关（Vitest 与 Playwright E2E 保持默认关闭以确保测试隔离）；
  - 落库前校验 SSE 完成帧与错误帧防止断流污染缓存，命中回放输出分帧 SSE 流及 `X-Agentic-Cache-Hits` / `X-Agentic-Upstream-Ms` / `X-Agentic-Cache-Saved-Ms`；
  - 限定仅当 `OPENAI_BASE_URL` 明确指向 `deepseek.com` 时才允许联网搜索隐式复用 `env.OPENAI_API_KEY`。
- **冷启动 SQLite 自动恢复与「设置 → 存储」可视化管理面板**：
  - 修复空白本地存储冷启动时自动激活并渲染远端 SQLite 活跃画布，支持同 ID 较新远端快照对账；
  - 在 `SettingsDrawer` 的「存储」子页新增 `DatabaseStorageSection`，直观呈现 SQLite 引擎状态、4 维持久化计数、会话落库明细、LLM 缓存热开关与清理操作。
- **Docker 部署加固与课程文档/PPTX 同步**：
  - `docker-compose.yml` 改用命名数据卷 `agentic_data` 与默认本机回环绑定 `127.0.0.1:8787` + 容器内热配放行；
  - 同步更新 `UML-MODELING.md`、`COURSE-REPORT.md`（内嵌核心 UML 图表）、`TEAM-CONTRIBUTION-TEMPLATE.csv`、`ROADSHOW-AND-DEMO-GUIDE.md` 与 12 页清新风汇报 `PPTX`。

## Impact

- Affected specs: `server-host`
- Affected code: `src/server/**`, `src/tools/**`, `src/agent/runtime/mock.ts`, `src/app/**`, `vite.config.ts`, `playwright.config.ts`, `docker-compose.yml`, `Dockerfile`, `docs/course/**`
- **Non-goals**: 不修改 `src/shared/` 冻结公共类型契约；不改动任何既有工具协议 Schema 与协同线协议格式。
