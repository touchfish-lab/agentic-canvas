## 1. 独立 Node 服务端 `/api/embeddings` 对齐

- [x] 1.1 在 `src/server/index.ts` 导出 `./embeddings.js`，按 `EMBEDDING_*` -> `OPENAI_*` 回退构造 `EmbeddingsProxyOptions`，挂载 `/api/embeddings`（含 512KB 请求体上限 413 守卫）
- [x] 1.2 在 `src/server/__tests__/server-routes.test.ts` 新增 `/api/embeddings` 路由测试（503 未配置、400 非法参数、413 超大请求体、200 正常返回向量）

## 2. 工作台协同身份装配与只读工具预览直通

- [x] 2.1 在 `src/app/App.tsx` 通过稳定 Ref 向 `createPanelDepsFor` -> `createPanelAssembly` 注入 `getLocalActorIds`（`LOCAL_USER_ACTOR_ID` + `selfPeer.actorId`）与 `getPeerNames`（在线协作者昵称 + 本地用户昵称）
- [x] 2.2 在 `src/agent/panel/useAgentHarness.ts` 将 `summarize_canvas_history` 与 `inspect_canvas` 加入 `READ_ONLY_TOOLS`
- [x] 2.3 在 `src/agent/panel/__tests__/useAgentHarness.test.tsx` 与 `src/app/__tests__/workbench-overhaul.test.tsx` 补充只读工具预览直通与工作台协同归因集成测试

## 3. 配置模板与文档同步

- [x] 3.1 更新 `.env.example`、`README.md` 与 `docs/AGENT-ARCHITECTURE.md`，补齐 `VITE_AGENT_SEARCH_MODE`（`keyword` / `semantic` / `hybrid`）、`EMBEDDING_*`、`/api/embeddings` 以及 `connect_elements` / `inspect_canvas` / `summarize_canvas_history`

## 4. 全量校验

- [x] 4.1 运行 `npx @fission-ai/openspec@1.14.0 validate m4-collab-embeddings-wiring --strict` 通过，确认 `src/shared/` 零改动
- [x] 4.2 运行 `npm run lint && npm run format:check && npm run typecheck && npm test && npm run build && npm run build:server` 全部通过
