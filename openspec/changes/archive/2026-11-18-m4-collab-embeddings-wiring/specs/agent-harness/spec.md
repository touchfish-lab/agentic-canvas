## ADDED Requirements

### Requirement: 组装层注入实时协同身份与只读工具预览直通

应用顶层组装与宿主必须（MUST）保证多人协同身份、Dry-Run 只读直通及同源向量代理在开发态与独立生产态下行为一致：
1. 工作台装配 `AgentPanelDeps` 时必须（MUST）注入当前会话的本地操作者集合（同时包含本地单机 `actorId` 与协同会话 `selfPeer.actorId`）以及在线协作者昵称映射，且在线成员变化不得（MUST NOT）销毁正在运行的会话实例；
2. 面板适配层在开启 Dry-Run 预览确认模式时必须（MUST）对所有只读内置工具（含 `summarize_canvas_history` 与 `inspect_canvas`）跳过预演拦截直接执行；
3. 独立 Node 服务端 `createAgenticServer` 必须（MUST）与开发服务器同源挂载 `POST /api/embeddings` 并实施一致的密钥回退与请求体体积保护。

#### Scenario: 协同会话中本机与远端事务在上下文中准确归因
- **WHEN** 用户在工作台中拥有协同会话 `selfPeer.actorId` 与在线协作者昵称映射，并触发 Agent 上下文构建或 `summarize_canvas_history`
- **THEN** `selfPeer.actorId` 提交的事务归因为本地用户（`local-user`），远端协作者提交的事务归因为 `remote-user` 并携带协作者昵称，且成员列表更新不触发 `AgentHarness` 重建

#### Scenario: Dry-Run 预览模式下调用新增只读工具不触发确认拦截
- **WHEN** 用户开启 `previewMode: true`，模型调用 `summarize_canvas_history` 或 `inspect_canvas`
- **THEN** 适配层不调用 `dryRunTool`、不弹出待确认状态，直接调用 `executeTool` 返回只读分析结果

#### Scenario: 独立生产服务端同源提供 `/api/embeddings`
- **WHEN** 客户端向 `createAgenticServer` 发起 `POST /api/embeddings`
- **THEN** 未配置密钥时返回 HTTP 503，请求体超过 512KB 时返回 HTTP 413，配置有效密钥与上游时返回 HTTP 200 与嵌入向量数组
