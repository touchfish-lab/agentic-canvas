# 设计文档：三级语义缩放与导出近景化（#200）

## D1. 阈值与内容策略集中到 `lod.ts`

- `LOD_FAR_SCALE = 0.5`、`LOD_NEAR_SCALE = 1.0`；`resolveLod(scale)` 返回 `far`（`< 0.5`）/ `mid`（`0.5 ≤ scale < 1.0`）/ `near`（`≥ 1.0`）。单测以常量本身驱动边界（`LOD_FAR_SCALE - ε`、恰好 `LOD_FAR_SCALE` 等），阈值改动行为随之变化。
- 标题 = 文本首个换行符之前的片段（空白折叠）；摘要 = 标题之后的首行 / 首句。`lodDisplayText(text, lod)` 纯函数：`far` 返回标题首行，`mid` 返回标题 + 一行摘要（按 `LOD_SUMMARY_MAX_CHARS` 码点安全截断并加 `…`），`near` 返回原文。摘要不做 AI 生成。
- `lodLabelFontSize(base, scale)` 用 `1/scale` 补偿，上限取 `max(base, LOD_FAR_FONT_SIZE_MAX)`，大标题不因 32px 上限被反向缩小；`lodLabelScale` 与字号补偿同源且保底 `>= 1`，避免 `foreignObject` 被压缩到原尺寸以下。`LOD_FAR_CONNECTOR_STROKE_WIDTH` 控制远景线宽。
- `App.tsx` 用 `useMemo(() => resolveLod(effectiveScale), [effectiveScale])` 得到离散字符串，传入主画布 `<CanvasView lod={lod} viewportScale={lod === 'far' ? effectiveScale : 1} />`；仅远景消费连续 scale，中/近景传常量避免无谓 props 变化。feed 视图内嵌 `CanvasView` 不传这些 props，保持 `near`。

## D2. 渲染层最小侵入

- `CanvasViewProps` 增加可选 `lod?: CanvasLod`（默认 `near`）与 `viewportScale?: number`（默认 `1`），两处 `<ElementView>` 调用透传；`ElementView` 再分派给 `TextElementView` / `ShapeElementView` / `ConnectorElementView`。
- `ElementLabel` 增加 `lod` / `viewportScale` / `constrainToNode` 参数：`far` 用 `lodLabelFontSize` 跳过 `fitFontSize` 启发式（否则 `charsPerLine` 会把补偿字号压回 9px），并按补偿倍数放大 `foreignObject`；放大以对齐边为锚点（左对齐固定左边缘、右对齐固定右边缘、居中向两侧扩展），避免文本横向跳移。非近景标签 div 写 `data-lod-full-text` / `data-lod-font-size`，远景 `foreignObject` 写 `data-lod-scale` / `data-lod-near-*`，供导出回填；`mid` 与 `near` 沿用既有 `fitFontSize`。
- 远景放大标签层设 `pointerEvents="none"`，点击 / 拖拽交回按真实 `element.size` 渲染的图形；文本元素另补透明命中层承接交互。图形标签在远景约束在节点内并单行省略，避免反色文字溢出底色块后失去对比度。
- `ConnectorElementView` 在 `far` 时线宽用 `LOD_FAR_CONNECTOR_STROKE_WIDTH` 且 `hasLabel = false`；近 / 中景标签组沿用原有 `data-role` 与文本。14px 透明热区保持，远景细线仍可点选 / 双击编辑。
- 若 #199 的 `SceneFrameLayer` 已合入，远景时只渲染标题栏、不渲染细边框与「重排」按钮（通过 `lod` prop 控制）；本分支基于 main 独立开发，不引入对 #199 的硬依赖。

## D3. 导出始终近景

- `serializeCanvasSvg` 在 clone + 瞬态净化之后，遍历 `[data-lod-full-text]` 节点：把 `textContent` 回填为全文，把内联 `font-size` 恢复为 `data-lod-font-size`，并把 `foreignObject` 的 `width` / `height` / `x` / `y` 按 `data-lod-near-*` 还原、清掉只服务于屏上交互的 `pointer-events`（单测断言 far / mid 导出均与近景逐字节一致）。
- 远景连线在 `connector-line` 上记录近景线宽、标签文本、中点与标签宽度、标签主题色；远景不渲染标签组（满足 DOM 断言），`serializeCanvasSvg` 按同一几何重建近景标签组并还原 `stroke-width`，随后清理全部 `data-lod-connector-*` 元数据。
- **导出前把 `CanvasView` 的 LOD 强制为 near** 不可行（同步导出契约 + React flush 等待），因此采用「全文 + 连线元数据回填」；PNG 与 SVG 共用 `serializeCanvasSvg`，保持同步契约与 `notifyExportOutcome` 行为。
- 面板与 E2E 的导出几何 / 逐字节断言（`export.test.tsx`、`@F9.19`）只读取 tag + 几何属性，不读 div 的 `fontSize`，新增元数据属性需加入导出清理列表，避免污染既有断言。

## D4. 性能与验收

- LOD 是离散三档字符串，App 以 `useMemo` 稳定该字符串；中/近景向 `CanvasView` 传常量 `viewportScale = 1`，LOD 相关 props 不再随连续缩放变化，仅远景按当前 `effectiveScale` 连续重算补偿字号；v1 未对 `ElementView` 做 memo 化。`.canvas-frame` 的 220ms transform 过渡与文字层级切换并存，远景字号补偿按当前 `effectiveScale` 一次计算，避免阈值附近抖动（可在 `lod.ts` 加滞回常量，但 v1 用离散 scale 传参已足够）。
- 100 节点 + 30 连线的 0.25 ~ 2.5 连续缩放实测（headless Chromium 1440×900，6 趟往返共 180 帧）平均 51.7 FPS / p95 33.3ms，明细写入 PR；`@F2.14` E2E 冒烟在真实 Chromium 里切换 30% / 70% / 100% 三档并断言文本层级、远景连线标签消失、远景 SVG / PNG 导出近景化。
- 本地门禁同 AGENTS.md 第三节；功能追踪矩阵新增 1 项并同步文档计数（63→64，与 #195 / #199 的计数按各自 base 分支独立处理）；主规格库计数留待 `/opsx:archive` 统一同步，避免与并行分支冲突。
