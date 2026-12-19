## Why

当用户展开多步 AI 指令的执行记录（`ExecutionLog` / `EpisodeExecutionGroup`）排查或审阅每一步工具调用时，当前视图存在两处明显体验局限（issue `#238`）：
1. **平铺卡片缺乏时间轴演进与耗时占比感知**：展开后的多张 `RecordCard` 只是无层级的灰框堆叠，缺少步骤时间轴串联、工具动作语义标签、单轮总耗时统计及各步耗时占比条，多步推理中哪一步最耗时、哪一轮已被撤回不够一目了然。
2. **展开后悬停单步或单个元素 Chip 无画布聚光联动**：此前只有悬停折叠摘要头（`exec-episode-summary-toggle`）才会触发画布瞬态高亮（`transient-highlight`）；一旦用户点开摘要去审阅具体的第 1 步、第 2 步卡片或悬停某颗 `exec-ref` 元素胶囊，画布反而没有任何实时聚光响应。

## What Changes

- **纵向执行时间轴轨道、步骤节点与耗时占比条（`ExecutionLog.tsx` + `sessionView.ts` + `execution-timeline.css`）**：
  - 扩展 `summarizeEpisodeRecords` 派生单轮总耗时（`totalDurationMs`）与单步峰值耗时（`maxStepDurationMs`），在轮次摘要行展示总耗时胶囊（`data-testid="exec-episode-duration"`）。
  - 将展开态 `exec-episode-cards` 升级为带左侧纵向轨道与步骤序号节点（`data-testid="exec-timeline-node"`）的结构化时间轴，为每张步骤卡片增加语义动作分类徽章与可视化耗时占比条（`data-testid="exec-duration-bar"`），并为已撤回轮次（`is-reverted`）提供虚线弱化时间轴视觉态。
- **步骤卡片级与元素胶囊级画布双向聚光联动**：
  - 悬停任一步骤卡片（`.exec-card`）时，画布即时仅聚光该单步受影响的元素集合（`record.result.affectedIds`）；
  - 悬停或键盘聚焦单颗受影响元素胶囊（`.exec-ref`）时，画布聚光进一步收敛至该单一目标元素，点击胶囊继续平滑平移并高亮选中目标。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `agent-panel`: 升级展开态执行记录为纵向步骤时间轴（含单轮总耗时、步骤耗时占比条、已撤回视觉态）并补齐单步卡片与单元素胶囊的画布瞬态聚光联动。

## Impact

- `src/agent/panel/sessionView.ts`
- `src/agent/panel/ExecutionLog.tsx`
- `src/app/styles/execution-timeline.css`、`src/app/main.tsx`
- `src/agent/panel/__tests__/execution-timeline-spotlight.test.tsx`
