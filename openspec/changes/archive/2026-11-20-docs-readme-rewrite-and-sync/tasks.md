# Tasks: docs-readme-rewrite-and-sync

## 1. 重写根目录 README
- [x] 1.1 重写 `README.md`，覆盖产品亮点、30 秒快速上手（Mock / 应用内设置直配 / 生产宿主与协同）、核心交互与安全特性、系统架构图、质量与 AI 评测体系、完整环境变量与目录/命令速查及文档导航

## 2. 同步关联技术与协作文档
- [x] 2.1 更新 `docs/QA-AND-EVAL-FRAMEWORK.md` 至 36/36 功能矩阵、36 题 Golden、108 题扰动与 8 项定向变异探针（含 Phase 3 `#126`/`#127`）
- [x] 2.2 更新 `docs/AGENT-ARCHITECTURE.md` 同步应用内供应商配置、DSH 中间件/熔断/实时 Steering、批量删除保护、`@` 提及与 `/` 技能及最新测试工具链
- [x] 2.3 更新 `docs/TOOLS-AND-SAFETY.md` 补齐 `summarize_canvas_history`、批量删除自动保护（4.5）与供应商配置安全护栏（4.6）
- [x] 2.4 更新 `.env.example`（应用内配置引导、`ALLOW_REMOTE_PROVIDER_CONFIG`、`STATIC_DIR`）与 `AGENTS.md`（同步当前状态与本地校验命令）

## 3. 校验与交付
- [x] 3.1 运行 `npm run format:check`、`npm run lint`、`npm run typecheck`、`npm test`、`npm run build` 与 `openspec validate --all --strict`，确认零错误且 `src/shared/` 零改动
- [x] 3.2 通过 `gh` 创建分支、提交并创建关联 Issue `#132` 的 PR
