## Why

在画布上排布多张流程图卡片、对比矩阵或阶段节点时，当前手工排版体验存在两处核心短板（issue `#238`）：
1. **拖拽仅支持边/中线对齐，缺少等距磁吸与像素间距标尺**：当用户想把第 3 张卡片摆放到与前两张卡片间距相等的位置（或插入两张卡片正中间）时，没有任何等距吸附与实时像素间距提示，只能靠肉眼估测。
2. **浮动工具条多选排版能力过于单薄**：多选节点时顶部浮动工具条仅提供「水平居中」与「垂直居中」两个按钮（且默认画板尺寸仍停留在旧版 `1200×800`），用户若需左/右/顶/底对齐、横纵等距分布、统一卡片宽高尺寸或一键网格/行列整理，必须打开右侧检查器面板甚至手工逐个调整。

## What Changes

- **拖拽等距磁吸与双端像素间距标尺（`equalSpacingSnap.ts` + `SpacingGuidesLayer.tsx`）**：拖拽单节点或多选组靠近同排/同列相邻元素的等距位置（两侧顺延 `A — B — [拖拽]` 或中间插入 `A — [拖拽] — B`，`5px` 阈值内）时自动磁吸对齐，并在 `<g data-layer="guides">` 层实时渲染工字双端间距标尺与 `${gap} px` 高对比胶囊（按住 `Alt` 临时禁用吸附，导出 SVG/PNG 自动剥离）。
- **多选智能排版浮层（`MultiLayoutPopover.tsx` + `layoutHelpers.ts` 扩展）**：
  - 修正 `computeMultiAlignUpdates` 默认画板尺寸至 `1600×1000`，新增 `computeSizeMatchUpdates`（统一等宽 / 统一等高 / 统一尺寸）与 `computeTidyArrangeUpdates`（横向等距成行 / 纵向等距成列 / 紧凑网格排布）。
  - 在 `SelectionToolbar` 多选态内联新增紧凑「排版 ▾」入口（`data-testid="selection-layout-toggle"`），点击弹出分组可视化智能排版面板（六向对齐、横纵等距分布、尺寸统一、一键智能整理），所有操作均通过单条原子用户事务提交并支持单步 `Ctrl/Cmd+Z` 撤销。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `element-arrangement`: 扩展多选尺寸统一（等宽/等高/等尺寸）、一键行列/紧凑网格整理与拖拽等距磁吸间距标尺。
- `workbench-ui`: 在多选上下文浮动工具条中新增「排版」弹出面板，同时严格保持既有工具条单行宽度与响应式收纳契约。

## Impact

- `src/canvas/interactions/equalSpacingSnap.ts`
- `src/canvas/renderer/SpacingGuidesLayer.tsx`、`src/canvas/renderer/CanvasView.tsx`
- `src/app/ui/layoutHelpers.ts`、`src/app/ui/MultiLayoutPopover.tsx`、`src/app/ui/SelectionToolbar.tsx`
- `src/app/styles/smart-arrange.css`、`src/app/main.tsx`
- `src/canvas/__tests__/equal-spacing-and-arrange.test.tsx`
