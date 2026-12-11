# Design: 拖拽引用 Chip 与同源上下文光圈

## 1. 同源预算常量与光圈派生（`src/agent/context/build.ts`）

将原本散落在 `build.ts` 与 `src/app/assembly.ts` 中的预算数值抽为单一真相源：

```ts
export const SHARED_CONTEXT_BUDGET = {
  nearbyLimit: 8,
  historyLimit: 5,
  defaultMaxChars: 12_000,
  minMaxChars: 1_000,
  maxMaxChars: 16_000,
  contextWindowRatio: 0.125,
} as const
```

- `resolveCanvasContextBudget(contextWindow?: number)` 计算与原先 `assembly.ts` 数值完全一致的 `{ nearbyLimit, historyLimit, maxChars }`；
- `assembly.ts` 调用 `createContextSnapshot(store, { ...resolveCanvasContextBudget(contextWindow), localActorIds, peerNames, mentionedIds })`；
- `deriveContextHaloIds(store, options)` 在 `options.hasChips === false`（无自动选区 Chip 且无手动 `@` Chip）时直接返回空数组 `[]`；否则使用与 Harness 完全相同的 `resolveCanvasContextBudget(contextWindow)` 及当前快照的 `selectedIds` / `mentionedIds`（有效引用 Chip 去重合集）/ `localActorIds` / `peerNames` 调用 `buildCanvasContext`，返回 `ctx.nearby.map((item) => item.id)`。
- 由此保证：对同一快照与选区/引用输入，画布光圈 ID 集合与 Harness 构建上下文产出的 `nearby` ID 集合在算法与预算参数上严格同源。

## 2. 画布元素拖入 `[data-context-drop]` 目标（`src/canvas/renderer/CanvasView.tsx`）

- 拖拽移动节点期间（`drag.mode === 'move'`），`<svg>` 持有指针捕获（`setPointerCapture`），因此指针移出画布覆盖到统一指令栏（`data-context-drop="command-bar"`）上方时 `pointermove` / `pointerup` 仍由 `<svg>` 接收。
- 命中检测 `findContextDropTarget(clientX, clientY)`：
  - 遍历页面中带 `[data-context-drop]` 的可见元素，检查 `(clientX, clientY)` 是否落入其 `getBoundingClientRect()`（同时在浏览器中兼顾 `elementsFromPoint`），兼容真机 Chromium 与 jsdom 单测；
  - 命中时为该目标元素设置 `data-context-drop-active="true"`（样式层直接作用于 `.canvas-command-bar[data-context-drop-active='true']` 呈现主题色虚线高亮边框、外发光、上浮与「松手添加为上下文引用」提示气泡），移出、松手/取消或窗口 `pointerup`/`pointercancel`/`blur` 时立即清除；
  - 命中 `[data-context-drop]` 上方松手时：
    - 提取被拖元素 ID：多选整组拖拽（`drag.groupPeers`）取全部 `Object.keys(drag.groupPeers)`，单选拖拽取 `[drag.id]`；
    - 直接清空 `drag` 与对齐辅助线，**不调用 `commitMoves` / `onElementMove` / `onElementsMove`**，被拖元素瞬时回弹到原 `position`，Store 事务数与 Yjs 协同文档零变化；
    - 触发 `onContextDrop(draggedIds)`。
  - 若松手时未位于 `[data-context-drop]` 上方，完整保留原有单选/多选移动提交逻辑。

## 3. 指令栏去重 Chip 与光圈联动（`CanvasCommandBar.tsx` + `App.tsx`）

- `CanvasCommandBarHandle` 扩展 `addMentionIds(ids: readonly string[]): void`：将拖入的 ID 合并进 `manualMentionIds`（复用现有 `@` 提及数据结构，按 ID 自动去重，与自动选区 Chip 自动去重）。
- `CanvasCommandBar` 新增 `onActiveContextRefsChange?: (refs: ActiveContextRefsSnapshot) => void`（含 `{ hasChips: boolean; mentionedIds: readonly string[] }`），当有效引用 Chip 集合变化时同步给 `App.tsx`。
- `App.tsx` 基于 `store` 快照、有效 Chip 集合及当前 `runtimeConfig.contextWindow` / 协同身份参数，调用 `deriveContextHaloIds` 派生 `contextHaloIds` 并传给 `CanvasView`（`hasChips === false` 时提前返回空数组）。
- `CanvasView` 新增 `contextHaloIds?: readonly string[]`，在独立图层 `<g data-layer="context-halo" pointerEvents="none">` 中为每个 `nearby` 元素渲染淡虚线光圈（节点渲染圆角虚线框，连线渲染虚线路径），使用 `data-role="context-halo"` 与 `data-halo-element-id={id}`（不复用 `data-element-id`，避免干扰画布元素计数）。
- `src/canvas/export.ts` 的 `transientSelectors` 同步登记 `'[data-layer="context-halo"]'`，确保导出 SVG / PNG 不掺入上下文虚线光圈。
