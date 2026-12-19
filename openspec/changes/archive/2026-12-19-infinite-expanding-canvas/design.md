# Design: infinite-expanding-canvas

## 1. 动态画布世界边界（`src/canvas/canvasBounds.ts`）

- 默认最小画幅：`DEFAULT_CANVAS_WIDTH = 1200`、`DEFAULT_CANVAS_HEIGHT = 800`；
- 触发阈值与缓冲：当内容包围盒左/上边 `< 40` 或右/下边分别 `> 1160` / `> 760` 时，向外留出 `160px` 呼吸留白并按 `80px` 步进取整扩张，避免每拖动 1px 频繁抖动重排；
- 当内容全部落在 `[40..1160] × [40..760]` 内（或空白画布）时，精确返回 `{ x: 0, y: 0, width: 1200, height: 800 }`。

## 2. 渲染层与舞台坐标一致性（`CanvasView.tsx` & `App.tsx`）

- `CanvasView` 新增可选 `originX = 0`、`originY = 0`：
  - `<svg width={width} height={height} viewBox={`${originX} ${originY} ${width} ${height}`}>`
  - 背景 `<rect>` 与点阵 `<rect>` 均定位在 `(originX, originY, width, height)`；
  - 指针到画布逻辑坐标反算统一叠加 `originX` / `originY`；
  - 行内文本编辑器等绝对定位 HTML 子层通过 `left: x - originX, top: y - originY` 与 SVG 视口严格对齐。
- `App.tsx`：
  - `.canvas-frame` 宽高使用 `canvasSurface.width` / `canvasSurface.height`；
  - `measureStageLayout` 读取 `data-origin-x` / `data-origin-y`（默认 `0`），使 `canvasOrigin` 始终指向逻辑原点 `(0, 0)` 的页面位置，`viewportFit`、`projectCanvasBoxFromLayout`、小地图与「适应」无需改动数学公式即可原生支持四向扩张（含负坐标）；
  - 复制元素偏移不再被 `CANVAS_WIDTH - el.size.width` 强行截断；
  - `export.ts` 读取 SVG 的 `viewBox` 尺寸与偏移，完整导出扩张后的全画布内容。

## 3. 解除布局引擎与 AI 的 `1200×800` 尺寸束缚

- `create-elements-layout.ts`：
  - `layered-lr`：每列保持自然节点宽 + 充裕水平间隙（含边标签时 `>= 84px`，否则 `>= 56px`），单行舒展上限放宽到 8 层（横向自由延展至 `2400px+`），仅超长链路（`> 8` 层）才温和折成两行；
  - `layered-tb`、`radial`、`grid`：均按自然节点尺寸与舒适留白计算世界坐标，不因超过 `1200×800` 而强行缩扁；
  - `resolveOverlaps`：只做下界防负漂移（允许自由向右、向下无限延展），绝不把节点硬夹回 `1200×800` 造成反撞重叠。
- `mindmap.ts`：
  - 当分支与叶子数较少时保持 `1200×800`；当单侧叶子较多（例如 12–16 个双行叶子卡）时，自动按自然高度扩张 `canvasHeight`（最高可达 `1400px+`）并适度放宽 `canvasWidth`（例如 `1360–1520px`），让每个叶卡保持舒适 `44–56px` 高度与宽松组间留白。
- `arrange-elements.ts`：
  - `row` / `column` / `grid` 按实际内容自然排列，取消“超过 `1200×800` 就报错拒绝”的容量限制。
- `render.ts` & `create-elements.ts`：
  - 提示词明确告知 AI 画布可随内容自动扩张，自由创作时优先追求清晰舒展与可读性。
