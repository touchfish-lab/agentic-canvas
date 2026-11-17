# Proposal: M4 跨模块联调收口（独立服务端 Embeddings 挂载、工作台协同身份注入与只读工具对齐）

## Why

PR #82（前端工作台改造）、#91（B 线语义检索与协同总结）、#92（A 线独立 Node 服务端宿主与文档）与 #93（C 线连线创建与离线规则体检引擎）采用并行开发合入 `main`，在各自单元内全部达标，但跨模块组装交界处留有 4 项联调缝隙（其中独立服务端 `/api/embeddings` 路由已在 Issue #84 中约定合入后补接）：

1. 独立 Node 生产服务端 `createAgenticServer`（`src/server/index.ts`）尚未挂载 `POST /api/embeddings`，导致 `npm start` 同源生产模式下语义检索请求返回 404（仅 `vite.config.ts` 开发中间件已挂载）；
2. `src/app/App.tsx` 的 `createPanelDepsFor` 在装配 `createPanelAssembly` 时未注入 `getLocalActorIds` 与 `getPeerNames`，导致协同模式下本机 `selfPeer.actorId` 产生的事务在 Agent 上下文与 `summarize_canvas_history` 中被归类为 `remote-user`；
3. `src/agent/panel/useAgentHarness.ts` 的 `READ_ONLY_TOOLS` 遗漏新合入的只读工具 `summarize_canvas_history` 与 `inspect_canvas`，开启 Dry-Run 预览确认模式时会对只读工具额外调用一次 `dryRunTool`；
4. `.env.example`、`README.md` 与 `docs/AGENT-ARCHITECTURE.md` 尚未同步列出 `VITE_AGENT_SEARCH_MODE`（含 `hybrid`）、`EMBEDDING_*`、`/api/embeddings` 及新增工具说明。

## What Changes

- 在 `src/server/index.ts` 导出 `./embeddings.js`，按 `EMBEDDING_*` 优先、回退 `OPENAI_*` 解析 `EmbeddingsProxyOptions`，并在 `createAgenticServer` 中挂载 `POST /api/embeddings`（含 512KB 请求体上限保护，与 `vite.config.ts` 严格一致）；
- 在 `src/app/App.tsx` 通过稳定引用（`Ref`）向 `createPanelDepsFor` -> `createPanelAssembly` 注入 `getLocalActorIds`（`LOCAL_USER_ACTOR_ID` + `selfPeer.actorId`）与 `getPeerNames`（合并在线 `collabStatus.peers` 与本地 `workbenchPrefs.userName`），保证协同房间身份与显示昵称实时同步且不触发 `AgentHarness` 重建；
- 在 `src/agent/panel/useAgentHarness.ts` 的 `READ_ONLY_TOOLS` 集合中补入 `'summarize_canvas_history'` 与 `'inspect_canvas'`，确保预览确认模式下只读工具直通执行；
- 同步更新 `.env.example`、`README.md` 与 `docs/AGENT-ARCHITECTURE.md`，补齐语义检索环境变量、独立服务端 `/api/embeddings` 路由以及 `connect_elements` / `inspect_canvas` / `summarize_canvas_history` 工具清单。

## Capabilities

### New Capabilities

- 无新增独立 capability。

### Modified Capabilities

- `agent-harness`：补充组装层协同身份注入、只读工具预览直通以及独立服务端向量代理同源对等约定。

## Impact

- 服务端宿主：`src/server/index.ts`、`src/server/__tests__/server-routes.test.ts`
- 应用组装与面板适配：`src/app/App.tsx`、`src/app/__tests__/workbench-overhaul.test.tsx`、`src/agent/panel/useAgentHarness.ts`、`src/agent/panel/__tests__/useAgentHarness.test.tsx`
- 配置与文档：`.env.example`、`README.md`、`docs/AGENT-ARCHITECTURE.md`
- 公共类型：`src/shared/` 零改动。
