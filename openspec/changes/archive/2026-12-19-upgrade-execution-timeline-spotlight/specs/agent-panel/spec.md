## ADDED Requirements

### Requirement: 展开态纵向执行时间轴、耗时占比条与三级画布聚光联动

在保持已完成轮次默认折叠（`data-expanded="false"`）及运行中单行状态契约的前提下，当用户展开 `EpisodeExecutionGroup` 时，`exec-episode-cards` 必须（MUST）呈现纵向步骤时间轴轨道、步骤序号状态节点（`data-testid="exec-timeline-node"`）、动作分类标识以及按本轮峰值步骤耗时归一化的步骤耗时占比条（`data-testid="exec-duration-bar"`，当存在有效 `durationMs` 时）；轮次摘要在总耗时大于 0 时展示总耗时徽章（`data-testid="exec-episode-duration"`），已撤回轮次（`isReverted`）必须（MUST）呈现可区分的撤回弱化时间轴样式。鼠标悬停展开后的单张步骤卡片（`.exec-card`）时必须（MUST）触发该步受影响元素的画布瞬态聚光，悬停或键盘聚焦单颗元素胶囊（`.exec-ref`）时必须（MUST）将画布瞬态聚光收敛至该单一元素。

#### Scenario: 展开多步执行记录并逐级悬停步骤卡片与元素胶囊联动画布聚光

- **WHEN** 一轮包含多步工具调用的 AI 指令完成后，用户点击 `exec-episode-summary` 展开时间轴，依次将鼠标悬停在第 1 张步骤卡片、该卡片内的某颗 `.exec-ref` 元素胶囊上，最后移出卡片
- **THEN** 展开区域呈现带步骤序号节点与耗时占比条的纵向时间轴；悬停步骤卡片时画布仅聚光该步受影响的元素集合，移入单颗 `.exec-ref` 胶囊时画布聚光收敛至该单一元素，移出卡片后画布瞬态聚光立即清除
