# 设计文档：归因透镜与轮次 / 协作者瞬态高亮（#195）

## D1. 默认关闭的透镜与持久化语义

- 保持本地存储键 `ac::canvas::attribution::v1`：`loadAttributionEnabled()` 仅在存储值恰好为 `'true'` 时返回 `true`；无值、非法值、存储读写异常均返回 `false`。`saveAttributionEnabled()` 仍只在用户主动切换时写入，因此显式开启并刷新后保持开启。
- 顶栏 `attribution-toggle-btn` 文案改为「归因透镜」，`title` 说明「审阅期按需区分我 / AI / 远程协作者」；`aria-pressed` 与图例、角标、筛选态的既有联动不变，关闭透镜时清空 `attributionFilter`，避免残留半透明弱化态。
- 导出菜单「包含归因角标」开关的既有契约不变：透镜关闭时即使开关打开也带不出角标，提示文案同步改为顶栏「归因透镜」。

## D2. 瞬态高亮的纯派生结构

- `CanvasViewProps.transientHighlight?: { readonly ids: readonly string[]; readonly origin: AttributionKind }` 为可选 prop；缺省 / `ids` 为空时渲染层零额外节点。
- 高亮集合由 `WorkspaceShell` 的 `transientHighlight` state 与 `attributionSummary` / `auditSummary` 纯派生，不写 Store、不新增事务、不进持久化。来源分三类：
  - 执行记录轮次：`ExecutionRecordEntry` 中同一 `episode` 的成功记录 `result.affectedIds` 去重并集；
  - 审计时间线：`AuditLogEntry.affectedIds`，与轮次高亮同构，渲染层统一与现存元素取交集；
  - 协作者：`attributionSummary.byElementId` 中 `kind === 'remote'` 且 `actorId === 目标 actorId` 的元素（本地头像映射为 `user`，使用本地 actorId 集合）。
- `origin` 取该来源的归因类别（轮次按该轮事务 origin / actorId 派生，条目用 `entry.actorKind`，协作者头像用 `remote`；本地头像用 `user`），颜色沿用 `ATTRIBUTION_PALETTE[origin].accent`；没有对应归因信息时回落 `agent`，保证视觉一致。

## D3. 渲染层叠加层与导出隔离

- `CanvasView` 在 `<g data-layer="transient-highlight" pointerEvents="none">` 内为每个存在的高亮 id 计算既有 `overlayBBox`（连线用折线包围盒，节点用 `computeBoundingBox`）并绘制 `data-role="transient-highlight-ring"` 的描边外环；非高亮元素用 `dimmed` 弱化到 `0.25`，与已有 `attributionFilter` 的弱化语义一致但互斥触发。
- `src/canvas/export.ts` 的 `transientSelectors` 增补 `[data-layer="transient-highlight"]`；对 `[data-transient-dimmed]` 节点按 CSSOM 移除 `opacity` / `transition`（不依赖 `style` 字符串全等，兼容 Chromium 省略默认 `ease` 的序列化），`style` 为空时才删除属性，保留元素其它内联样式；SVG / PNG 导出与悬停态完全解耦，复用既有 clone + 净化路径。
- 叠加层不接管指针事件，不修改选中框、hover 轮廓、控制点或 `data-highlighted` / `data-focused` 语义，避免破坏既有画布交互与 E2E 断言。

## D4. 交互接入与离开即清除

- `ExecutionLog` 新增可选 `onTransientHighlight` / `onTransientFocus` / `onTransientBlur`：分组头 `onMouseEnter` / `onFocus` 上报该轮 `{ ids, origin }`，`onMouseLeave` / `onBlur` 分别清空 hover / focus 槽；`onBlur` 用 `relatedTarget` 是否仍在该分组内避免子元素间切换时闪烁。
- `AuditTimeline` 新增同名可选回调与分离的清理入口：卡片 `onMouseEnter` / `onFocus` 上报该条 `affectedIds`，`onMouseLeave` 只清 hover 槽（`onClearTransientHover`），`onBlur` 只清 focus 槽；卡片设 `tabIndex={0}` 以支持键盘 focus。
- hover 与键盘 focus 使用两个独立来源槽（`focus` 优先于 `hover`），鼠标离开与失焦分别只清各自来源；`AgentPanel` 透传 `onTransientHighlight` / `onTransientFocus` / `onTransientBlur` 到 `ExecutionLog`；`App.tsx` 的 `WorkspaceShell` 对抽屉执行记录与审计面板分别注入回调，协同浮层头像与 `collab-peer-list` 行注入按 `actorId` 派生集合并分别读写 hover / focus 槽。
- 抽屉收起、标签切换、组件卸载时由回调的空集合与依赖 `rightCollapsed` / `rightTab` / `view` / `zenMode` 的清理 effect 清除高亮，保证「离开即清除」；不新增快捷键，`Alt` 语义保持不变。

## D5. 旧用例适配与验收

- 依赖默认染色的单测（`export-feedback-and-badge-toggle.test.tsx`、`workspace-polish.test.tsx`）改为显式在测试前置打开透镜；E2E（`f9-ux-audit/issue-161-export-feedback-badge.spec.ts`、`issue-147-selection-toolbar-layout.spec.ts`、`f2-viewport-workbench.spec.ts`、`f6-realtime-collab.spec.ts`、`issue-160-health-grace-labels.spec.ts`）按新默认态显式开透镜或去掉旧默认断言。
- 新增 `src/app/__tests__/attribution-lens.test.tsx`（默认关闭 / 显式开启刷新保持 / 纯派生高亮集合单测）与 `e2e/specs/attribution-lens.spec.ts`（默认无染色、悬停轮次高亮集合恰好等于 affectedIds、移开消失），登记 `@F2.12` 到 `e2e/helpers/feature-matrix.ts`；`f6-realtime-collab.spec.ts` 双窗口用例补充悬停 B 协作者行精确高亮断言，`attribution-lens.spec.ts` 补充键盘 focus、审计条目与抽屉切换清理断言；导出净化在悬停态下的精确回滚由 `export.test.tsx` 单测覆盖。
- 真机 E2E 与全量 CI 一律交由 PR 线上执行（本机不跑 E2E），本地仅跑 `openspec validate --all --strict`、lint / format / typecheck / unit test / build / eval:mock / test:matrix。
