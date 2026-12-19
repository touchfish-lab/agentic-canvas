# Proposal: infinite-expanding-canvas

> 关联 Issue：#310（基于 PR #309 / #298 演进）

## 背景与问题

当前工作台虽支持平移、缩放与小地图，但画布表面在 `App.tsx` 与 `CanvasView.tsx` 中仍写死为 `1200×800` 的固定 `<svg viewBox="0 0 1200 800">` 画板：

1. 任何拖到或生成到 `x > 1200`、`y > 800` 或负坐标的元素都会被 SVG 边界直接裁切，白色背景和点阵网格不会自动延展；
2. 为了不越界被裁切，AI 提示词与所有自动布局工具（`create_elements` 自由布局、`mindmap`、`arrange_elements`）都被强行关在 `(40,40)–(1160,760)` 盒子里，复杂长链路或高密度导图被迫严重压缩字号与间距，甚至被 `arrange_elements` 报错「当前画布放不下」。

## 目标与变更内容

1. **画布表面随内容四向自动扩张**：
   - 新增纯函数 `computeCanvasSurfaceBounds`（`src/canvas/canvasBounds.ts`），保底 `{ x: 0, y: 0, width: 1200, height: 800 }`，当元素逼近或超出边界（含负坐标）时按步进留足边距自动向四面扩张；
   - `CanvasView` 支持 `originX` / `originY` 与动态 `width` / `height`，同步 `viewBox`、背景与点阵覆盖、指针反算坐标、行内编辑浮层与 SVG/PNG 导出；
   - `App.tsx` 用 `canvasSurface` 替代固定 `1200×800` 驱动 `.canvas-frame`、`<CanvasView>`、舞台布局测量、复制偏移、小地图与导出。
2. **彻底解除 AI 与布局引擎的 `1200×800` 边界上限**：
   - `create_elements`（`layered-lr` / `layered-tb` / `radial` / `grid` / `avoidOverlap`）按节点自然宽度与边标签间隙舒展排布，不再硬压回 `1200×800` 导致挤压或反撞重叠；
   - `mindmap` 在分支与叶子较多时自动扩张逻辑场景尺寸（保底 `1200×800`，密集导图自动扩展至更宽更高的舒适画幅）；
   - `arrange_elements` 整理大批量元素时不再受限于 `1200×800` 而拒绝执行；
   - 更新系统提示词 `render.ts` 与工具描述，明确告知 AI 画布可随内容无限自动扩张。

## 非目标

- 不修改 `src/shared/` 公共类型文件；
- 当文档所有元素位于 `[0..1160]×[0..760]` 内时，画布表面严格保持 `{ x: 0, y: 0, width: 1200, height: 800 }`，保证既有单测与 E2E 零回归。
