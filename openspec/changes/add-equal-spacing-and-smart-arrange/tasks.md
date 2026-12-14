## 1. OpenSpec 规格与等距磁吸/排版几何算法

- [x] 1.1 创建并严格校验 `add-equal-spacing-and-smart-arrange` OpenSpec 变更工件
- [x] 1.2 实现 `src/canvas/interactions/equalSpacingSnap.ts`（横纵同带等距磁吸检测与双端间距标尺数据生成）及 `src/app/ui/layoutHelpers.ts` 扩展（`1600×1000` 边界修正、尺寸统一、一键行列/紧凑网格排布）

## 2. 画布间距标尺渲染层与多选智能排版浮层

- [x] 2.1 新增 `SpacingGuidesLayer.tsx` 并接入 `CanvasView.tsx` 单节点与多选组拖拽回路
- [x] 2.2 新增 `MultiLayoutPopover.tsx` 与 `smart-arrange.css`，并在 `SelectionToolbar.tsx` 内联挂载紧凑「排版 ▾」开关（严格保持 `issue-147` 单行宽度与溢出菜单契约）

## 3. 测试验证与前后对照截图

- [x] 3.1 新增 `src/canvas/__tests__/equal-spacing-and-arrange.test.tsx` 覆盖横纵顺延/中间插入等距吸附、标尺渲染与导出剥离、尺寸统一与网格排版集成测试，通过全量本地门禁并采集浅色/深色前后对照截图
