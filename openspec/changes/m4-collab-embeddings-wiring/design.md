# Design: M4 跨模块联调收口设计

## Context

仓库已完成 M1~M3 各子系统核心能力交付并合入 `main`，但在「独立 Node 宿主」「工作台顶层装配」与「面板 Dry-Run 拦截」三处跨线交界上仍需对齐，确保开发态（Vite）与生产态（`npm start`）、单机态与多人协同态、直接执行态与 Dry-Run 预览态的行为完全一致。

## Goals / Non-Goals

**Goals:**

1. 让 `createAgenticServer` 与 `vite.config.ts` 的 `/api/embeddings` 路由行为、环境变量回退优先级与 512KB 请求体保护完全一致；
2. 让 `App.tsx` 顶层组装的 `AgentPanelDeps` 动态读取当前会话 `selfPeer.actorId`、在线协作者昵称与本地自定义用户名，同时保持 `basePanelDeps` 引用稳定；
3. 让 `useAgentHarness` 的 `READ_ONLY_TOOLS` 完整覆盖全部只读内置工具；
4. 保持 `.env.example`、`README.md`、`docs/AGENT-ARCHITECTURE.md` 与代码实现零偏差。

**Non-Goals:**

- 不改动 `src/shared/` 公共契约；
- 不改动 `handleEmbeddings`、`buildCanvasVersionSummary` 或 `inspectCanvasDocument` 的内部算法。

## Decisions

### D1: 独立服务端 `/api/embeddings` 配置解析与体积守卫

- 与 `vite.config.ts` 的 `embeddingsOptions` 保持完全一致：
  - `apiKey = nonEmpty(env.EMBEDDING_API_KEY) ?? nonEmpty(env.OPENAI_API_KEY)`
  - `baseURL = nonEmpty(env.EMBEDDING_BASE_URL) ?? nonEmpty(env.OPENAI_BASE_URL)`
  - `model = nonEmpty(env.EMBEDDING_MODEL)`
- 在 `url.pathname === '/api/embeddings'` 分支读取可选请求体；若 `body !== undefined && body.byteLength > 512 * 1024`，直接返回 `413 { error: '向量请求体过大' }`，否则交由 `handleEmbeddings(toWebRequest(request, url, body), embeddingsOpts)` 处理并写出响应。
- 同时在 `src/server/index.ts` 增加 `export * from './embeddings.js'`，保持服务端模块导出完整。

### D2: 使用稳定 Ref 闭包向 `createPanelAssembly` 注入协同身份

- `createAppAssembly` 的 `getLocalActorIds` 与 `getPeerNames` 均设计为按需调用的无参函数（每次构造上下文快照或执行 `summarize_canvas_history` 时惰性读取）。
- 若直接把 `collabStatus.peers` 或 `workbenchPrefs.userName` 放进 `basePanelDeps` 的 `useMemo` 依赖数组，每当房间远端成员上下线或用户修改昵称时都会重建 `runtime` 与 `AgentHarness`，打断正在进行的会话状态。
- 因此在 `App()` 中使用 `collabIdentityRef` 保存最新的 `{ localActorIds, peerNames }` 快照，每次渲染同步更新 `collabIdentityRef.current`，向 `createPanelDepsFor` 传入稳定的读取器对象。这样既能实时反映最新协同成员昵称与本机身份，又不会造成无谓重装配。

### D3: 只读工具在 Dry-Run 预览模式下直通

- `summarize_canvas_history` 与 `inspect_canvas` 均不写入 `CanvasStore`，在 `useAgentHarness.ts` 中加入 `READ_ONLY_TOOLS` 后，`previewMode: true` 下直接走 `executeTool` 而不额外调用 `dryRunTool`。
