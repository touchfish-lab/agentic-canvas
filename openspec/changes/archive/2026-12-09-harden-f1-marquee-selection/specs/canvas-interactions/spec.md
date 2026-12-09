## ADDED Requirements

### Requirement: 空白拖拽框选须对同步连续指针序列保持原子一致
`CanvasView` 的空白拖拽框选（Marquee）处理 MUST 通过同步引用镜像框选状态，确保在 `pointerdown`、`pointermove` 与 `pointerup` 紧邻到达且尚未完成中间渲染批次时，仍能正确计算命中元素并提交选区，且 E2E `@F1.4` 框选用例 MUST 基于节点与画布真实包围盒在画布可视边界内完成拖拽。

#### Scenario: 同一事件批次内连续派发 pointerdown/pointermove/pointerup 仍准确选中
- **WHEN** 用户或自动化驱动在单次渲染批次内连续对画布背景触发 `pointerdown`、`pointermove` 与 `pointerup`（位移不小于 `MARQUEE_MIN_DRAG_PX`）
- **THEN** `CanvasView` 准确计算框选包围盒并选中全部相交元素，不因闭包滞后丢弃框选

#### Scenario: 真机 E2E `@F1.4` 在画布边界内动态框选三节点
- **WHEN** `e2e/specs/f1-canvas-authoring.spec.ts` 执行 `@F1.4` 框选步骤
- **THEN** 用例先确认选中锚点已收起，再按三节点真实包围盒且不超过 `<svg>` 边界的坐标完成拖拽，拖拽过程中 `[data-role="marquee-box"]` 可见，抬手后 `inspector-multi-align` 稳定可见
