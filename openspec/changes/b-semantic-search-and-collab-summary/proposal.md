# Proposal: B 线可插拔语义检索、多人协同归因解释与版本总结汇报

关联 Issue: #84

## 背景与目标

对照 `docs/TEAM_PLAN.md` 中成员 B（Agent Runtime 与检索）在 M3 波 1、波 2 及 M4 的职责清单，目前 `main` 主干在以下三项能力与交付工件上尚需补齐：

1. **可插拔元素检索与语义检索（B5 / 组 2 挑战项）**：当前 `search_elements` 仅支持字符串子串精确匹配，尚未抽象出统一的 `CanvasElementSearcher` 接口，也缺少通过同源 `/api/embeddings` 代理与余弦相似度实现的向量语义检索与混合检索路径。同时，独立 Node 服务端 `src/server/index.ts` 与 `vite.config.ts` 的代理路由尚未完全对齐。
2. **多人协同「谁改了什么」上下文注入与版本总结汇报文案（B2 / 组 3 挑战项）**：当前 `buildCanvasContext` 的 `HistorySummary` 仅标注 `origin: 'user'`，无法区分本地用户与远程协作者；系统内也缺少从归因事务流完整重演版本变更、还原已删除元素原名、隔离已撤销事务并生成汇报提纲的只读工具。
3. **代码仓库与架构交付文档（M4）**：`README.md` 尚缺少启动指南（Mock 模式、线上大模型模式、多人协同模式与独立服务端）、环境变量说明表与仓库目录说明；`docs/AGENT-ARCHITECTURE.md` 与 `docs/M1-ACCEPTANCE.md` 需同步更新。

## 变更范围

- **服务端向量代理**：新增 `src/server/embeddings.ts` 提供 `/api/embeddings` OpenAI-compatible 代理，并在 `vite.config.ts` 挂载开发/预览路由（`src/server/index.ts` 与 `.env.example` 正由 Issue #85 并行改造，待其合入后再由后续小 PR 或 rebase 接线，避免重复修改）。
- **可插拔检索层**：在 `src/agent/search/` 建立 `CanvasElementSearcher` 接口与三种检索模式（`keyword`、`semantic`、`hybrid`），提供内容指纹 LRU 向量缓存、余弦相似度排序及离线降级逻辑，接入 `search_elements` 工具。
- **协同归因上下文与版本总结工具**：在 `src/agent/context/version-summary.ts` 实现基于 `resolveActiveTransactions` 的有效事务重演引擎，扩展 `buildCanvasContext` 的 `HistorySummary` 角色区分，并新增内置只读工具 `summarize_canvas_history`。
- **测试与交付文档**：新增检索模块、服务端 embeddings 代理与版本总结全链路自动化测试；新增 `docs/B-SEARCH-AND-COLLAB-SUMMARY.md`（供 A 线统稿参考）并更新 `docs/M1-ACCEPTANCE.md` 的 B 线验收记录。

## 明确边界

- `src/shared/` 目录零改动，不引入公共类型变更。
- 不修改在审 PR #82 调整的工作台前端页面组件（`App.tsx`、`AgentPanel.tsx` 等），也不修改 Issue #85 正在认领的 `src/server/index.ts`、`.env.example`、`README.md` 与 `docs/AGENT-ARCHITECTURE.md`（如 #85 在本 PR 合并前已入 `main`，则 rebase 后补上 `src/server/index.ts` 的 `/api/embeddings` 挂载）。
