# 设计说明：harden-f1-marquee-selection

## 1. `CanvasView` 框选引用镜像（`src/canvas/renderer/CanvasView.tsx`）

- 引入 `MarqueeState` 局部类型与 `marqueeRef = useRef<MarqueeState | null>(null)`；
- 封装 `updateMarquee(next: MarqueeState | null)` 同步更新 `marqueeRef.current = next` 与 `setMarquee(next)`；
- `handleSvgPointerDown`、`handlePointerMove`、`finishMarquee`、`handlePointerUp`、`handlePointerCancel` 均通过 `marqueeRef.current` 判断与读取当前框选态，确保同步连续的指针事件不依赖中间 React 重渲染即可完整选中。

## 2. 单元测试与真机 E2E 加固

- 单元测试（`src/canvas/__tests__/canvas-polish.test.tsx`）：在同一 `act()` 回调内连续派发 `pointerDown → pointerMove → pointerUp`（中间不 flush 重渲染），验证仍能准确选中框内元素；
- 真机 E2E（`e2e/specs/f1-canvas-authoring.spec.ts`）：
  - `Escape` 后等待 `[data-role="connection-port"][data-anchor="right"]` 隐藏；
  - 读取 `svgBox` 与 `nodeA` / `nodeB` / `nodeC` 的真实 `boundingBox()`，把框选起点/终点夹紧在 `[svgBox.x + 8, svgBox.x + svgBox.width - 8]` 与 `[svgBox.y + 8, svgBox.y + svgBox.height - 8]` 之间且完全覆盖三个节点；
  - `mouse.move` 完成后等待 `[data-role="marquee-box"]` 可见再 `mouse.up()`。
