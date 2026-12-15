## Context

浏览器向同源 `/api/openai/*` 发起 SSE 流式请求时，会携带 `accept-encoding: gzip, deflate, br, zstd`、`host`、`connection` 等请求头。Node 22/24/26 内置的 undici `fetch` 仅自动解压 `gzip`/`deflate`/`br`，不支持 `zstd`。同时，DeepSeek V4.1 将 `deepseek-flash` / `deepseek-v4-pro` 作为主力模型，并通过 `thinking: { type: 'enabled' }` + `reasoning_effort` 控制思考模式。

## Decisions

1. **代理层显式禁用上游编码压缩**：在 `handleProviderProxy` 构建上游 `Headers` 时，删除 `host`、`connection`、`content-length` 并设置 `accept-encoding: identity`。既避免上游返回 undici 无法解压的 `zstd`，也消除压缩流对 SSE 分片的缓冲延迟；保留响应侧删除 `content-encoding` / `content-length` / `transfer-encoding` 的保护逻辑。
2. **DeepSeek V4.1 思考协议兼容**：
   - `isDeepSeekReasoningModel` 覆盖 `reasoner`、`deepseek-r1`、`deepseek-flash`、`deepseek-v4`，多步工具调用时自动回传已缓存的 `reasoning_content`。
   - `isDeepSeekThinkingToggleModel` 覆盖 `deepseek-flash`、`deepseek-v4`，开启思考档位时同时发送 `thinking: { type: 'enabled' }` 与 `reasoning_effort`；若上游 400 拒绝思考参数则回退重试并剥离两者。
   - 保留预设 `defaultModel: 'deepseek-chat'` 以不破坏既有单测契约，在 `quickModels` 首部增加 `deepseek-flash` 与 `deepseek-v4-pro`。
3. **底部指令栏错误可见性**：仅在 `!liveStatusMirroredInDrawer && !busy` 且 `entries` 最新条目为 `kind === 'error'`（且未被用户关闭）时，在 `CanvasCommandBar` 上方渲染紧凑错误条（解析 `parseProviderFailureMessage` 的标题/建议，并提供「重试」「查看详情」「关闭」），折叠态胶囊亦显示失败状态，避免与已打开抽屉内的 `ErrorEntry` 重复。
4. **窄视口体检胶囊避让**：在 `.workspace-body[data-drawer-open='true']` 或视口宽度 `<= 1180px` 时，将 `.workbench-slot-health-capsule` 移至画布右上角（`top: 14px; bottom: auto; right: calc(18px + var(--workbench-drawer-inset, 0px))`），与底部指令栏和右下角缩略图彻底解耦。

## Risks

- 部分非标准代理可能忽略 `accept-encoding: identity` 仍返回 gzip/br；保留响应侧 `content-encoding` 清理仍能配合 undici 自动解压正常工作。
- 底部指令栏错误条使用 `role="alert"` 时需严格受 `!liveStatusMirroredInDrawer` 门控，防止抽屉展开状态下与 `AgentPanel` 产生双 `alert` 节点破坏测试和无障碍朗读。
