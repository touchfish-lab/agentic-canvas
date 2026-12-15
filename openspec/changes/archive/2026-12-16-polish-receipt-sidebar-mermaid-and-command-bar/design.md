## Context

改动回执、侧栏、Mermaid 预览与底部指令栏的交互细节在真实长链路操作与窄视口下直接影响可用性。

## Decisions

1. **审阅分类筛选**：`ChangeReceipt` 维护 `activeFilter: ChangeReceiptItemKind | null`；点击任一统计按钮在 `kind` 与 `null` 间切换；当 `receipt.episode` 变化或面板关闭时复位。
2. **详情定位自动展开**：`EpisodeExecutionGroup` 新增可选 `focusNonce?: number`；采用 React 推荐的渲染期受控状态同步（记录 `lastFocusNonce`）在 `focusNonce` 递增时将 `expandedOverride` 置为 `true`，同时在 `AgentPanel` 对匹配的 `EpisodeExecutionGroup` 透传 `focusNonce`。
3. **折叠侧栏搜索保留**：移除 `Sidebar.tsx` 第 323 行的 `!collapsed &&`，仅在 `!collapsed` 时渲染文字与 `<Kbd>`，复用既有 `.sidebar.is-collapsed .sidebar-search-btn` 样式。
4. **Mermaid 预览与单行输入**：预览 SVG 通过 `height: 100%; max-height: 100%` 配合 `viewBox` + `preserveAspectRatio="xMidYMid meet"` 完整缩放，深色模式通过 CSS 变量 `--mermaid-edge-stroke` 提亮连线和箭头。

## Risks

- 需注意现有 `ChangeReceipt` / `Sidebar` / `ExecutionLog` 测试中对统计胶囊 `data-testid` 或按钮计数的断言，保持 `data-testid="change-receipt-stat-${kind}"` 与 `aria-label` 完全兼容。
