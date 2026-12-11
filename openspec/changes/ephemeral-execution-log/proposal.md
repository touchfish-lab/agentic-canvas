# Proposal: 抽屉内执行记录瞬态化（运行中单行状态，完成后按轮折叠）

## Why

当前抽屉内的工具执行记录按每次工具调用渲染一张独立卡片，多步任务时抽屉迅速被大量卡片占满，用户既难以在不打开抽屉时感知进度，又在完成后被过程细节干扰。

本变更按 #197 目标借鉴瞬态活动（ephemeral activities）模式：运行中途用单行状态覆盖刷新（并在统一指令栏上方同步展示，不打开抽屉也能看到当前步骤）；完成后每轮折叠为一行紧凑摘要，支持按需展开审计明细或直接在折叠态撤回此轮，同时确保含失败调用的轮次默认展开以便即时定位错误。

## What Changes

- **运行中瞬态单行状态（`exec-live-status`）**：
  - 轮次运行中不再刷屏渲染多张工具卡片，而是只渲染一行覆盖刷新的状态：`正在调用 {toolName}…（第 k 步）`；
  - 当「对话与审计」抽屉处于打开状态时，该行状态在抽屉内渲染为 `data-testid="exec-live-status"`，同时在画布统一指令栏（#192）上方镜像展示同一进度文案；当抽屉关闭时，统一指令栏上方直接承载唯一 `data-testid="exec-live-status"`，确保运行中 DOM 内 `exec-live-status` 恒为 1 个节点。
- **完成后按轮折叠摘要（`exec-episode-summary`）**：
  - 每轮结束后收拢为一行摘要：`N 次工具调用 · 影响 M 个元素`（若本轮存在画布变更事务，紧接 `· 撤回此轮` 按钮；若已撤回，标注 `已撤回`）；
  - 点击摘要或聚焦后按 `Enter` 展开该轮全部 `RecordCard`（含入参、结果 JSON 折叠块与 `affectedIds` 引用 Chip），再次点击 / 按 `Enter` 收起；
  - 含失败工具调用的轮次默认展开，错误码与自纠提示直接可见；
  - 会话刷新恢复后，无失败调用的轮次默认折叠，含失败调用的轮次默认展开；
  - 折叠态下可直接点击「撤回此轮」，撤回后摘要显示「已撤回」。
- **纯函数派生与兼容范围**：
  - 在 `src/agent/panel/sessionView.ts` 新增纯函数 `summarizeEpisodeRecords` 与 `deriveLiveExecutionStatus` / `formatLiveExecutionStatus`，不修改任何执行记录数据结构、持久化格式或 Harness 事件协议。

## Capabilities

### Modified Capabilities

- `agent-panel`：更新「工具执行记录展示」需求，从常驻多卡展开切换为运行中单行瞬态状态 + 完成后按轮折叠摘要（失败轮次默认展开、折叠态支持直接撤回）。

## Impact

- 涉及文件：`src/agent/panel/sessionView.ts`、`src/agent/panel/useAgentHarness.ts`、`src/agent/panel/ExecutionLog.tsx`、`src/agent/panel/AgentPanel.tsx`、`src/agent/panel/CanvasCommandBar.tsx`、`src/app/App.tsx`、`src/app/styles/workbench.css`。
- 不修改 `src/shared/`、不修改持久化会话格式、不修改 `AgentHarness` 事件。
- 与旧「卡片默认展开」及旧「撤回本轮 AI 改动」文案强耦合的单测与 E2E 将同步更新，并在 PR 中列出。
