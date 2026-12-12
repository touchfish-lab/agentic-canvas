## 1. 共享上下文预算与同源光圈派生

- [x] 1.1 在 `src/agent/context/build.ts` 抽出 `SHARED_CONTEXT_BUDGET`、`resolveCanvasContextBudget` 与 `deriveContextHaloIds` 并经 `src/agent/context/index.ts` 导出
- [x] 1.2 更新 `src/app/assembly.ts` 改用 `resolveCanvasContextBudget`，确保 Harness 与光圈共用同一预算配置

## 2. 画布拖拽引用与光圈渲染

- [x] 2.1 在 `src/canvas/renderer/CanvasView.tsx` 实现 `[data-context-drop]` 悬停高亮、松手零事务回弹并回调 `onContextDrop`，同时新增 `contextHaloIds` 淡虚线光圈层（`pointerEvents="none"`）
- [x] 2.2 在 `src/agent/panel/CanvasCommandBar.tsx` 暴露 `addMentionIds` 去重追加引用 Chip，并对外同步有效引用集合变化；在 `src/app/App.tsx` 接线 `onContextDrop` 与 `contextHaloIds`
- [x] 2.3 在 `src/app/styles/workbench.css` 补充 `[data-context-drop-active="true"]` 拖拽放置高亮态样式

## 3. 测试与验收门禁

- [x] 3.1 新增单测覆盖：单选/多选拖入生成去重 Chip 且位置与 Store 事务数不变、拖回画布内正常移动回归、同一快照与选区下光圈 ID 集合 === Harness 实际注入 `nearby` ID 集合、Chip 清空时光圈消失
- [x] 3.2 新增真机 E2E（`e2e/specs/drag-to-reference-and-context-halo.spec.ts`，含单选拖入、多选 3 元素拖入去重、画布内正常拖动回归、上下文光圈显示与清空消失、协同房间对端文档零变更验证）并登记至 `e2e/helpers/feature-matrix.ts`
- [x] 3.3 运行全量本地门禁校验（`format:check`、`lint`、`typecheck`、`npm test`、`build`、`build:server`、`eval:mock`、`test:matrix`、`openspec validate`、Playwright E2E）
