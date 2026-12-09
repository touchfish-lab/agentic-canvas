# 提案：修复画布框选快速指针序列竞态并加固 F1.4 真机 E2E 框选坐标

> 关联 Issue：`#180`

## Why

PR `#178`（纯 OpenSpec 归档、零代码改动）在 GitHub Actions CI 中暴露了 `e2e/specs/f1-canvas-authoring.spec.ts:155`（`@F1.4` 框选后 `inspector-multi-align` 超时不可见）的偶发红灯。排查发现两处根因：

1. `src/canvas/renderer/CanvasView.tsx` 的框选状态 `marquee` 仅存于 `useState`，当高负载下 `pointerdown → pointermove → pointerup` 在同一渲染批次连续派发时，`handlePointerMove` / `handlePointerUp` 读取旧闭包中的 `marquee === null` 而丢弃框选；
2. `e2e/specs/f1-canvas-authoring.spec.ts` 在 `Escape` 后未确认锚点/选中态收起，且使用写死的 `svgBox.x + 860` 作为拖拽终点，在 1440×900 自适应缩放下该终点越出 `<svg>` 边界落入右侧面板。

## What Changes

- `src/canvas/renderer/CanvasView.tsx`：新增 `marqueeRef` 与 `updateMarquee()`，使 `handlePointerMove` / `finishMarquee` / `handlePointerUp` / `handlePointerCancel` 同步读取最新框选态，消除 React 批处理窗口丢框选竞态；
- `src/canvas/__tests__/canvas-polish.test.tsx`：新增同批处理连续 `pointerdown → pointermove → pointerup` 框选单元测试；
- `e2e/specs/f1-canvas-authoring.spec.ts`：`@F1.4` 等待 `Escape` 清除选中后按三节点真实 `boundingBox()` 与 `svgBox` 边界计算严格在画布内的框选起终点，并在抬手前断言 `[data-role="marquee-box"]` 可见。
