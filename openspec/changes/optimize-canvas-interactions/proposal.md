## Why
#269 减少画布拖动重绘，保持行内编辑和越界操作连续性。

## What Changes
- 悬停单个元素时，未变化的节点复用原渲染。
- 连续移动指针时，每帧至多提交一次预览，结束时采用最新坐标。
- 双击编辑时，静态标签隐藏且多行输入完整显示。
- 起终点已知时，流式虚影与正式连线使用相同的圆角正交路由。
- 画板外微调和对齐时，保留合法越界位置，Escape 取消当前手势。
- 删除节点时，清除失效选区并避免重复广播，非 Mac 支持 Ctrl+Y。

## Capabilities
### New Capabilities
- `optimize-canvas-interactions`: 减少画布拖动重绘，保持行内编辑和越界操作连续性。
### Modified Capabilities

## Impact


- **要新增或修改的文件 / 模块 / 接口**：
  - `src/canvas/renderer/CanvasView.tsx`
  - `src/canvas/renderer/ElementView.tsx`
  - `src/canvas/renderer/SceneFrameLayer.tsx`
  - `src/canvas/interactions/InlineTextEditor.tsx`
  - `src/agent/harness/streamingGhostParser.ts`
  - `src/app/ui/layoutHelpers.ts`
  - `src/canvas/store.ts`
  - `src/app/useCanvasUndo.ts`
  - 对应单测文件：`src/canvas/__tests__/*`、`src/app/__tests__/useCanvasUndo.test.tsx` 及独立 OpenSpec change 工件。
- **明确不做（non-goals）**：
  - 不修改 `src/shared/` 公共类型；不新增画布业务功能或引入任何第三方白板/图形库；
  - 不修改 `src/app/App.tsx`、`src/agent/panel/*` 或 `src/app/styles*.css`（严格遵守跨 Issue 文件边界隔离，避免并行冲突）；
  - **严禁做视口外 `<g data-element-id>` DOM 卸载虚拟化**（`src/canvas/export.ts:103` 依赖克隆实时 SVG DOM，且 `@F9.4` E2E 断言画布全量节点 DOM 计数）。
