# Design: idle-health-capsule (#196)

## Architecture

- `src/app/ui/useIdle.ts`: 纯前端空闲判定 hook。通过内部 `{ idle, signal }` 状态与 `window.setTimeout(..., ms)` + 捕获阶段全局事件监听实现，避免 effect 同步 `setState`；仅在 `event.buttons > 0` 的拖拽移动、`pointerdown`、`keydown` 与 `activitySignal`（绑定画布事务序号）变更时重置空闲态。
- `src/app/ui/HealthCapsule.tsx`: 展示组件，不自持规则引擎逻辑，消费 `App.tsx` 中已含创作宽限过滤的 `healthReport`。汇总去重且排序后的 `problemIds` 与签名 `problemIds.join(',')`，按 `isolated-node -> 孤立`、`overlapping-nodes -> 重叠`、`duplicate-text -> 重复`、`hierarchy-disorder -> 层级`、`empty-shape -> 空白` 统计并仅渲染非零分类。
- `src/agent/panel/CanvasCommandBar.tsx`: 为 `CanvasCommandBarHandle` 新增 `submitWithSkillAndMentions(skillId, elementIds)`，严格按传入 `elementIds` 构造提及元素与 `audit-and-fix` 技能提示词发送（同步更新 `onMentionedIdsChange` 与指令栏提交），不夹带画布先前的无关手动/选区引用。
- `src/app/App.tsx`:
  - 去除 `healthOpen`、`healthPopover`、`health-check-btn`、`.health-badge`、`canvas-more-health-item`、`cmd-health`。
  - 通过 `WorkbenchShell` 的 `healthCapsule` 插槽在 `!healthCapsuleSuppressed && isIdle` 时渲染 `<HealthCapsule />`。
