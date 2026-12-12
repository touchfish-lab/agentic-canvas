# Change: 自动应用 + 原地改动回执 + 批量删除原地拦截，下线执行前预览

## Why

原有执行前 `dryRun` 预览审批卡与批量删除确认卡均驻留在右侧对话面板或指令栏内部，用户在审阅 AI 改写时需要在面板文本 ID 与二维画布坐标之间来回映射，破坏空间邻近原则。

按空间优先工作台决策，默认且唯一的画布改写策略收口为「自动应用 + 可撤回」：AI 改动直接写入 `CanvasStore`，在画布原地给出描边发光与「AI 改了 N 处 · 撤回此轮 · 详情」回执胶囊；仅批量删除 ≥ 3 个元素继续拦截，并将确认浮框直接放到画布待删区域的并集红框旁完成，同时彻底下线「改动前先预览」模式开关、`dryRunPreview` 偏好与 `dryrun-approval-card`。

## What Changes

- 下线执行前预览：移除 `src/app/modelConfigPreference.ts` 中的 `dryRunPreview`、`SettingsDrawer.tsx` 中的预览开关、`AgentPanel.tsx` / `CanvasCommandBar.tsx` 中的「自动应用 | 改动前先预览」开关与 `dryrun-approval-card`；`useAgentHarness.ts` 仅保留针对 `delete_elements` ≥ 3 元素的拦截路径。
- 新增原地改动回执组件 `src/app/ui/ChangeReceipt.tsx` 并挂载到 `WorkbenchShell` 的 `changeReceipt` 插槽：
  - 每轮完成且有成功画布写操作时，取该轮全部成功工具调用去重 `affectedIds` 数 `N`，展示「AI 改了 N 处 · 撤回此轮 · 详情」；
  - `CanvasView.tsx` 新增瞬态层 `<g data-layer="change-receipt-glow">`（导出时净化剔除），新增绿色、修改橙色、删除原位红色虚线轮廓，约 3s 淡出；
  - 改动区域在视口外时，胶囊贴近对应视口边缘并附方向箭头，点击可平移定位到改动区域；
  - 点击「撤回此轮」复用 `useCanvasUndo.revertEpisode`（保留人工后续修改），点击「详情」展开「对话与审计」抽屉并定位滚动到对应 `exec-episode-summary`；
  - 下一次画布指针按下、键盘编辑或新一轮开始时自动收起胶囊。
- 批量删除原地红框拦截：
  - 精简 `CanvasView.tsx` 的 `data-layer="dry-run-preview"` 层为仅服务删除场景的并集红色虚线框；
  - 在红框旁原地渲染 `delete-guard`（「将删除 N 个元素 · 级联 M 条连线」+「确认删除」「取消」），支持捕获阶段 `Enter` 确认与 `Esc` 取消（焦点位于输入框/可编辑节点时不拦截），`Esc` 优先于顶栏弹层与画布选区清空；取消时调用 `rejectPendingTool` 回传模型。
- 删改冲突的旧单测与 E2E，新增 `ChangeReceipt` 单测与 2 条冒烟 E2E 用例，并同步更新 `e2e/helpers/feature-matrix.ts`。
