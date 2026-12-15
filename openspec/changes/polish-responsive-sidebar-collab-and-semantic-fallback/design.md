## Context

在 840px~900px 窄屏分屏场景及真实 DeepSeek（无 `/embeddings`）会话下，侧栏、最近画布、协作弹窗、场景编辑器、执行记录工具名及向量检索 503 均暴露出体验粗糙点。

## Decisions

1. **窄屏侧栏抽屉模式**：`@media (max-width: 900px)` 保留 `.sidebar-collapse-btn` 与 `.new-canvas-btn`；`.sidebar.is-collapsed` 沿用工作台折叠轨道并隐藏「设置」文字防竖排；`.sidebar:not(.is-collapsed)` 以 `position: fixed; z-index: 60; width: 248px` 浮层展开完整导航与最近画布。窄屏抽屉开合独立于桌面偏好，浮层脱离网格时工作区明确占用第二列。
2. **向量 501/503 实例级熔断**：`createHttpEmbeddingProvider` 仅在收到 `status === 501` 或 `status === 503` 时记录 `unconfiguredMessage`（仅作用于当前 provider 实例），后续调用直接抛出 `EmbeddingUnavailableError` 跳过冗余 XHR；网络抖动或 500/429 等瞬态错误不熔断以便后续自动恢复。
3. **工具名全量中文化与表单多行化**：在 `TOOL_DISPLAY_NAMES` 补齐所有已注册内置工具中文名；在 `SceneEditor` 将 `结论`、`备注` 切为全宽 `TextAreaField`。

## Risks

- 需确认现有 `search.test.ts` 中对 503 降级测试是否期望单次或多次调用，熔断只针对 501/503 未配置场景且按实例隔离。
