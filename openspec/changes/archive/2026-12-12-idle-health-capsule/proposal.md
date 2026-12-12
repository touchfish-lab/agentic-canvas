# Proposal: idle-health-capsule (#196)

## Why

按 Horvitz 混合主动界面原则，自动化画布结构诊断应感知用户注意力：连续操作时不打断、零问题时完全隐身、停手片刻后轻声提示并给出可定位高亮与一键修复。当前顶栏「体检」按钮、角标、弹层与命令面板 `cmd-health` 入口分散用户注意力且在零问题/空闲期外同样占用顶栏常驻位，需要下线并由右下角静默体检胶囊取代。

## What Changes

- 新增 `useIdle(ms, options)` hook（默认 `2500ms`），仅在 `pointerdown`、拖拽中 `pointermove`（`buttons > 0`）、`keydown` 或画布事务活动信号发生时重置空闲计时，普通悬停不重置。
- 新增 `HealthCapsule` 组件（`data-testid="health-capsule"`），挂载于 `WorkbenchShell` 的 `healthCapsule` 插槽（画布右下角，随右侧抽屉开合自动避让）：
  - 当问题数为空、用户未空闲、Agent 运行中、批量删除确认中、正在拖拽/平移/行内编辑、空画布破冰卡显示中，或当前问题元素集合签名与本会话已关闭签名相同时完全不渲染 DOM。
  - 展示「检出 N 处问题」与分类计数（`孤立 · 重叠 · 重复 · 层级 · 空白`）。
  - hover/focus 时触发全部问题元素的瞬态高亮定位圈；点击「交给 AI 修复」清除无关选区并通过统一指令栏提交 `audit-and-fix` 技能 + 仅含问题元素的引用 Chip，修复结果自动应用并弹出改动回执。
  - 点击 `×` 按排序后的问题元素 ID 集合记录本会话签名；新增或变更问题集合后重新出现。
- 下线顶栏 `health-check-btn`、`.health-badge`、`health-popover` 弹层、窄窗口 `canvas-more-health-item` 以及命令面板 `cmd-health`。
