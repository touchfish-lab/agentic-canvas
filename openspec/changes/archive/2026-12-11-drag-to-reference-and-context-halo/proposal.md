# Proposal: 画布元素拖入指令栏生成引用 Chip 与同源上下文光圈

## Why

当前画布上下文裁剪（`CanvasSummary` / `Selected` / `Nearby`）在后台静默运行，用户对「AI 实际看到了哪些周边元素」缺乏空间直觉；同时引用画布对象仍需依赖键盘 `@` 检索或先选中再发问。

按 #198 目标引入两项空间直觉原语：
1. **拖拽引用**：直接把画布单个或多个选中元素拖到带 `data-context-drop` 属性的统一画布指令栏（#192）上松手，不改画布位置、不写任何事务、也不向协同对端广播，直接追加为与 `@` 同构的去重引用 Chip；
2. **上下文光圈**：指令栏存在任意选区或手动引用 Chip 时，用与 Harness 实际发送完全同源的共享预算常量调用 `buildCanvasContext`，将返回的 `nearby` 元素在画布上渲染淡虚线光圈（`pointerEvents="none"`），确保「用户看到的光圈集合 === 模型实际读到的 `nearby` 集合」；Chip 清空时光圈消失。

## What Changes

- **共享上下文预算与同源光圈派生（`src/agent/context/build.ts`、`src/app/assembly.ts`）**：
  - 抽出共享预算常量 `SHARED_CONTEXT_BUDGET` 与预算解析函数 `resolveCanvasContextBudget(contextWindow)`，由 `assembly.ts`（Harness 实际上下文构建路径）与 `deriveContextHaloIds`（画布光圈路径）共同使用；
  - `deriveContextHaloIds` 在无 Chip 时返回空数组，存在自动选区或手动 `@` Chip 时调用 `buildCanvasContext` 并返回 `nearby` 元素 ID 列表。
- **拖拽引用交互与光圈渲染（`src/canvas/renderer/CanvasView.tsx`、`src/agent/panel/CanvasCommandBar.tsx`、`src/app/App.tsx`）**：
  - `CanvasView` 移动拖拽过程中检测指针是否位于 `[data-context-drop]` 目标上方，命中的目标添加 `data-context-drop-active="true"` 高亮；
  - 在 `[data-context-drop]` 上方松手时取消本次移动（元素回到原位置、零 Store 事务、零协同广播），通过 `onContextDrop(ids)` 将单个或全部多选拖拽元素交给统一指令栏追加为去重引用 Chip；拖到画布内其他位置时保持正常移动回归不变；
  - `CanvasView` 新增 `contextHaloIds` 属性，在 `<g data-layer="context-halo" pointerEvents="none">` 中为每个 `nearby` 元素渲染淡虚线光圈（`data-role="context-halo"`，`data-halo-element-id`）。

## Capabilities

### Modified Capabilities

- `agent-context`：新增「同源上下文光圈计算」需求，要求光圈与 Harness 共用预算常量并调用同一 `buildCanvasContext`，保证两者 `nearby` 元素集合完全一致。
- `canvas-interactions`：新增「元素拖入指令栏生成引用 Chip」与「上下文光圈渲染」需求，确保拖拽引用不产生画布位移、事务与协同广播。

## Impact

- 涉及文件：`src/agent/context/build.ts`、`src/agent/context/index.ts`、`src/app/assembly.ts`、`src/canvas/renderer/CanvasView.tsx`、`src/agent/panel/CanvasCommandBar.tsx`、`src/app/App.tsx`、`src/app/styles/workbench.css`。
- 不改 `src/shared/`、不改上下文裁剪算法与预算数值、不做关键词/语义检索结果可视化。
