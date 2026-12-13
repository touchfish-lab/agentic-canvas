## 1. 面向对象建模深化

- [x] 1.1 在 `src/tools/` 提炼 `DefaultToolRegistry`、`CanvasInspectionRule` 策略接口 + 5 个具体规则类 + `CanvasRuleEngine`、`EpisodeTempIdMapper`、`InMemoryToolStore`，导出 `MockAgentRuntime` 并补齐单测
- [x] 1.2 在 `src/server/` 提炼 `Repository<TEntity, TKey>`、`PersistencePayloadValidator`、`PersistenceApiController`、`LlmCacheCoordinator`、`ProviderProxyController`

## 2. SQLite Schema v3、流式缓存守卫与网关搜索隔离

- [x] 2.1 新增 SQLite Migration v3（`llm_cache` 索引与 `runtime_settings` 表），扩展 `GET /api/db/health`、`PUT /api/db/cache/config`、`POST /api/db/cache/purge`、`DELETE /api/db/sessions`
- [x] 2.2 实现非测试环境默认开启 LLM 缓存、SSE 流完整性校验、分帧流式回放与命中耗时响应头，并在 Playwright E2E 保持 `ENABLE_LLM_CACHE=0` 隔离
- [x] 2.3 修复第三方 OpenAI 兼容网关 `env.OPENAI_API_KEY` 隐式回退至 DeepSeek 搜索导致的 HTTP 401，并增强搜索 401 诊断提示与单测

## 3. 前端冷启动恢复与「设置 → 存储」可视化管理面板

- [x] 3.1 修复清空 `localStorage` 冷启动自动激活远端 SQLite 画布、同 ID 较新版本对账与全清会话接口同步
- [x] 3.2 新增 `DatabaseStorageSection` 接入 `SettingsDrawer`「存储」子页与命令面板快捷入口，补充前端单测并确保符合文案与主题对比度门禁

## 4. Docker 部署加固与课程全套交付物同步

- [x] 4.1 加固 `docker-compose.yml` 命名数据卷 `agentic_data`、本机回环绑定与容器内热配置放行，统一全仓评测/矩阵统计数字
- [x] 4.2 同步升级 `UML-MODELING.md`、`COURSE-REPORT.md`（内嵌核心 UML 图表）、`TEAM-CONTRIBUTION-TEMPLATE.csv`、`ROADSHOW-AND-DEMO-GUIDE.md` 与 12 页汇报 `PPTX`
