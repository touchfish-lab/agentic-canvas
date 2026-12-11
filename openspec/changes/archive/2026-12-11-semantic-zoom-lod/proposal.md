# 三级语义缩放（LOD）（#200）

## 背景与问题

调研文档 §4.1 的 Sensecape 语义缩放与 §4.2 的 CanvasConvo 实地遥测表明，用户最依赖滚轮缩放在宏观全局与微观细节之间切换。当前原生 SVG 渲染器在任何 `effectiveScale` 下都绘制完整文本，节点一多、视口缩小就糊成一片；连线标签与线宽也不随远景收敛。宏观结构反而看不清。

## 目标与变更内容

- **集中常量与纯函数 `src/canvas/renderer/lod.ts`**：`LOD_FAR_SCALE = 0.5` / `LOD_NEAR_SCALE = 1.0`、`CanvasLod = 'far' | 'mid' | 'near'`、`resolveLod(scale)`、`lodDisplayText(text, lod)`、远景字号补偿 / 连线线宽 / 摘要长度常量；阈值调整后行为随之变化（以常量驱动单测）。
- **三档文本**：远景（scale < 0.5）只显示色块与标题首行，标题字号按 `1/scale` 补偿（带上限）保证屏幕上可读；中景（0.5 ≤ scale < 1.0）标题 + 一行摘要（超出省略）；近景（scale ≥ 1.0）完整文本。摘要取文本首行 / 首句，不做 AI 生成摘要。
- **远景连线**：线宽变细、隐藏连线标签；Scene Frame（#199，若已合入）在远景只显示标题。
- **导出恒定近景**：在 `ElementLabel` 与连线标签上记录全文 / 字号 / 标签元数据，`serializeCanvasSvg` 回填为近景视图；SVG / PNG 共用该路径，导出结果与当前缩放解耦。
- **`App.tsx` 传入 `effectiveScale` 派生的离散 `lod`**，feed 视图内嵌画布保持 `near`；不改缩放交互、缩放范围与 `CanvasStore`。
- **验收支撑**：常量驱动单测、三档渲染单测、远景连线 / 导出全文单测、100 节点连续缩放的 PR 描述帧率记录说明与 `@F2.14` E2E 冒烟。

## 非目标（Non-goals）

- 不做 AI 生成摘要、不改缩放交互 / `MIN_VIEWPORT_SCALE` / `MAX_VIEWPORT_SCALE` / `READABLE_SCALE_FLOOR` 的既有语义；
- 不改 `CanvasDocument` / `src/shared/` 公共类型、不改导出下载链路的同步契约；
- 不重写 `CanvasStore` / `AttributedTransaction` / `AgentHarness` 核心。
