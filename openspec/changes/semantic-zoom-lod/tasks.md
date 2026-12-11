# 任务清单（#200 semantic-zoom-lod）

## 1. OpenSpec 工件与常量层

- [x] 1.1 建立 `openspec/changes/semantic-zoom-lod` 四件工件与 canvas-rendering delta spec，`openspec validate` 通过
- [x] 1.2 新增 `src/canvas/renderer/lod.ts`：阈值 / 字号补偿 / 远景线宽常量、`resolveLod`、`lodDisplayText`、`lodLabelFontSize`

## 2. 渲染层三档与远景连线

- [x] 2.1 `CanvasViewProps` / `ElementView` 透传 `lod` 与 `viewportScale`，`App.tsx` 按 `effectiveScale` 派生离散 lod 且仅远景传连续 scale
- [x] 2.2 `ElementLabel` 按档切换文本、字号补偿与 foreignObject 尺寸，并写全文元数据属性；远景标签不接收指针事件，文本补真实尺寸命中层、对齐边锚定、图形标签单行约束
- [x] 2.3 `ConnectorElementView` 远景变细、隐藏标签；Scene Frame 若存在远景只显示标题

## 3. 导出近景化

- [x] 3.1 `serializeCanvasSvg` 按元数据回填全文 / 字号 / foreignObject 几何并清理 LOD 元数据与命中层属性
- [x] 3.2 far / mid 导出逐字节一致、远景 SVG / PNG 导出近景化单测与既有导出几何断言回归

## 4. 测试、矩阵与全量门禁

- [x] 4.1 常量驱动单测、三档渲染精确断言、远景交互 / 对齐 / 大标题缩放单测、远景连线与导出全文单测
- [x] 4.2 `e2e/specs/semantic-zoom-lod.spec.ts`（`@F2.14`）覆盖 30% / 70% / 100% 三档与远景 SVG / PNG 导出；登记功能追踪矩阵 64/64 并同步文档计数
- [x] 4.3 本地全量门禁通过；全量 Playwright E2E 交由 PR CI
- [x] 4.4 100 节点 + 30 连线的 0.25~2.5 连续缩放实测：headless Chromium 1440×900、6 趟往返 180 帧，平均 51.7 FPS / p95 33.3ms / >25ms 27 帧（明细记录于 PR 描述）
