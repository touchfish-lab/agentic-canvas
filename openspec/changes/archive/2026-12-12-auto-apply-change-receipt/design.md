# Design: 自动应用、原地改动回执与原地批量删除确认

## Context

- `WorkbenchShell`（#191）已提供 `changeReceipt` 插槽与居中定位样式 `.workbench-slot-change-receipt`。
- `useAgentHarness` 负责调度 `AgentHarness`、维护 `records`（含每条工具调用的 `episode`、`status`、`result.affectedIds`）以及 `pendingApproval` 挂起决策。
- `useCanvasUndo` 提供 `revertEpisode(episode)` 以事务为粒度生成逆向操作。

## Decisions

1. **只保留唯一自动应用路径**：`useAgentHarness` 移除 `previewMode` 选项，仅在 `call.toolName === 'delete_elements'` 且经 `dryRunTool` 估算 `plan.deletes.length >= 3`（或无 `dryRunTool` 时 `elementIds.length >= 3`）时暂停并生成 `PendingToolApproval`（`reason: 'destructive-delete'`）。
2. **原地改动回执数据采集**：在 `App.tsx` 中记录每轮开始前的文档快照 `preTurnElementsRef`，轮次 `busy` 由 `true` 转为 `false` 时收集最新完成轮次（`lastCompletedTurn` / 最新成功记录所属 `episode`）内全部 `ok: true` 工具调用的 `affectedIds` 去重集合，结合前后快照区分 `createdIds`、`updatedIds` 与 `deletedBoxes`，驱动 `CanvasView` 的 `change-receipt-glow` 瞬态层（3s 定时淡出）与 `ChangeReceipt` 胶囊位置计算（视口内贴近并集包围盒，视口外贴边缘并附方向箭头）。
3. **人工编辑精准保留**：优化 `useCanvasUndo.ts` 的 `buildEpisodeRevertPlan`，当目标轮次对既有元素仅执行 `update` 时，仅回退目标轮次实际修改过的字段，防止覆盖用户后续对同一元素其他字段（如文案 `text`）的手工修改。
4. **原地批量删除红框与键盘优先级**：`CanvasView.tsx` 的 `data-layer="dry-run-preview"` 只对 `plannedPreview.deletes` 中的非连线元素计算并集包围盒绘制单一红色虚线框；`App.tsx` 在 `.canvas-stage` 内贴近红框渲染 `data-testid="delete-guard"`，通过 `window` 捕获阶段（`capture: true`）监听 `Enter` / `Escape`（跳过 `INPUT`/`TEXTAREA`/`SELECT`/`contenteditable` 焦点），保证 `Esc` 优先取消删除而不被 `closeAll` 或画布取消选区吞掉。
