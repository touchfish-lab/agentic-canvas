# Design: 抽屉内执行记录瞬态化与按轮折叠

## 1. 纯函数派生层（`src/agent/panel/sessionView.ts`）

不新增持久化字段或 Harness 事件，完全基于既有的 `ExecutionRecordEntry[]` 与 `busy` 状态派生视图数据：

### 1.1 `summarizeEpisodeRecords(records: readonly ExecutionRecordEntry[])`

返回 `EpisodeExecutionSummary`：

- `toolCount` (`N`)：`records.length`
- `affectedIds`：收集所有 `status === 'success' && result?.ok === true` 记录中的 `result.affectedIds`，按首次出现顺序去重
- `affectedCount` (`M`)：`affectedIds.length`
- `hasFailure`：是否存在 `record.status === 'failure' || (record.result !== undefined && !record.result.ok)`
- `hasMutation`：是否存在 `record.status === 'success' && record.result?.ok === true && record.result.transaction !== undefined`
- `hasRunning`：是否存在 `record.status === 'running'`

### 1.2 `deriveLiveExecutionStatus(records, options)`

入参：`records: readonly ExecutionRecordEntry[]`、`options?: { busy?: boolean; activeTurnId?: string }`。

判定规则：
1. 优先查找最后一条 `status === 'running'` 的记录；若存在，返回 `{ toolName, step, episode, turnId }`（`step` 取 `record.step`，缺省回退为同 episode 内该记录的 1-based 序号）。
2. 若当前没有 `status === 'running'` 记录但 `options.busy === true`：
   - 若提供了 `activeTurnId`（优先取 `useAgentHarness` 在 `turn-started` 记录的权威 `activeTurnId`，从而在重试轮不追加 user entry 时也能精确隔离上一轮），在 `record.turnId === activeTurnId && record.status !== 'failure'` 的记录中取最后一条，维持单行状态在步骤切换间隙不闪烁消失；
   - 若本轮尚未发起任何工具调用，则返回 `null`（不会错误复用上一轮已完成或失败的记录）。
3. 其它情况返回 `null`。

格式化函数 `formatLiveExecutionStatus(status)` 固定输出：
`正在调用 ${status.toolName}…（第 ${status.step} 步）`。

## 2. 单一 `exec-live-status` 节点与双位展示

- 抽屉内（`AgentPanel`）与统一指令栏上方（`CanvasCommandBar`）共用同一份 `liveStatus`。
- `App.tsx` 计算 `drawerAgentShowsLiveStatus = view === 'canvas' && !rightCollapsed && rightTab === 'agent'`，传给 `CanvasCommandBar` 的 `liveStatusMirroredInDrawer` 属性；运行期间禁止直接切入展示页以免卸载活跃 Harness：
  - 画布视图抽屉未打开（或不在 AI 对话标签页、或处于专注模式）时：`CanvasCommandBar` 上方的状态条渲染 `data-testid="exec-live-status"`；
  - 画布视图抽屉打开且在 AI 对话标签页时：`AgentPanel` 活跃轮次内渲染 `data-testid="exec-live-status"`，同时 `CanvasCommandBar` 上方仍可见相同文案（`data-testid="command-bar-live-status"`），避免 DOM 中出现重复 `exec-live-status`；
  - 切换到全屏对话视图（`view === 'feed'`）时：`CanvasCommandBar` 与抽屉均不挂载，由 `AgentPanel(variant="feed")` 内的 `ExecutionLog` 承载唯一 `data-testid="exec-live-status"`。
- 在任意运行态场景下，DOM 中 `data-testid="exec-live-status"` 始终恰好为 1 个节点，每步原地覆盖刷新。

## 3. 按轮折叠摘要组件（`EpisodeExecutionGroup` in `src/agent/panel/ExecutionLog.tsx`）

抽屉内（`variant="sidebar"`）与 `ExecutionLog`（`dock` / `feed`）复用同一个 `EpisodeExecutionGroup` 组件：

- 运行中的当前轮次：不铺开历史卡片列表与折叠摘要，仅渲染单行 `LiveExecutionStatusRow`（`data-testid="exec-live-status"`）；若当前活跃轮已出现失败工具调用并进入自纠重试，同时在行内渲染 `role="alert"` 的结构化错误提示（`data-testid="exec-live-failure"`），保证错误码与自纠提示在运行中亦直接可见。
- 已完成的轮次：
  - 内部持有一个可选覆盖态 `expandedOverride: boolean | null`（初始为 `null`）；
  - 实际展开态 `expanded = expandedOverride ?? summary.hasFailure`；
  - 正常完成的轮次与刷新恢复后的非失败轮次默认折叠；含失败调用的轮次默认展开，错误码与自纠提示直接可见；
  - 摘要行（`data-testid="exec-episode-summary"`）包含：
    - 展开/收起切换按钮（支持点击与键盘 `Enter` / `Space`，`aria-expanded={expanded}`），显示 `N 次工具调用 · 影响 M 个元素`、失败角标（若 `hasFailure`）与 `已撤回` 徽标（若 `isReverted`）；
    - 同行右侧独立的「`撤回此轮`」按钮（不嵌套在切换按钮内部，保证折叠态可直接点击撤回且不误触展开）；
  - 展开态渲染该轮全部 `RecordCard`（完整保留入参折叠块、结果 JSON 折叠块与可点击高亮的 `affectedIds` Chip）。
- 在 `AgentPanel`（`variant="sidebar"`）中移除与摘要行重复的底部 `.sidebar-turn-footer` 撤回条，统一收敛到各轮 `exec-episode-summary`。
