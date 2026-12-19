# Tasks: infinite-expanding-canvas

- [x] 1.1 新增 `src/canvas/canvasBounds.ts` 实现 `computeCanvasSurfaceBounds` 四向自适应画布边界计算及单测
- [x] 1.2 升级 `CanvasView.tsx` 与 `src/canvas/export.ts` 支持动态 `originX` / `originY`、`viewBox`、背景延展、坐标反算与完整导出
- [x] 1.3 在 `src/app/App.tsx` 中用 `canvasSurface` 驱动 `.canvas-frame`、`<CanvasView>`、`measureStageLayout`、`Minimap` 与复制粘贴
- [x] 2.1 松绑 `src/tools/builtin/create-elements-layout.ts`（自然舒展尺寸、边标签充裕间距、无 `1200×800` 硬夹紧）
- [x] 2.2 升级 `src/canvas/layout/mindmap.ts` 按分支与叶子密度动态扩张场景宽高，消除密集压扁
- [x] 2.3 松绑 `src/tools/builtin/arrange-elements.ts` 容量拒绝限制并更新 `src/agent/context/render.ts` 与 `create-elements.ts` 提示词
- [x] 3.1 补齐无限画布、动态导图与自动整理单测，跑通全量本地门禁并在浏览器实测验证后开 PR
