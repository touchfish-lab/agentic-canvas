## Context

- `CanvasView.tsx` 目前在拖拽移动中通过 `computeSmartSnap` 计算 `5px` 边/中线对齐参考线（`<g data-layer="guides">`），尚未计算相邻节点间的间距相等关系。
- `SelectionToolbar.tsx` 受 `issue-147` 严格守护：多选 12 个图形时单行内联总宽须保持在舞台顶行避让窗口内（`460px ~ 700px`），且最窄屏 `collapseLevel === 2` 下 `selection-more-popover` 的溢出菜单项列表有精确顺序契约。

## Goals / Non-Goals

- **Goals**：
  - 提供媲美 Figma / Excalidraw 的拖拽等距磁吸与实时像素距离标尺反馈。
  - 在不展开右侧抽屉的前提下，通过「排版 ▾」浮层一站式完成六向对齐、等距分布、统一宽高与一键行列/网格整理，单步 `Ctrl/Cmd+Z` 可原子回退。
  - 100% 兼容 `SelectionToolbar` 单行宽度、顶行避让与 `selection-more-popover` 溢出菜单契约。
- **Non-Goals**：
  - 不修改 `src/shared/` 下的公共类型。
  - 不对 `SceneElement` 内部受布局引擎托管的子节点破坏场景契约（纯更新节点几何属性，单条用户更新事务落库）。

## Decisions

1. **同带等距匹配（Row / Column Band Filtering）**：
   - 横向等距仅在同一水平带（垂直投影重叠或垂直间距 `<= 120px`）的静止节点对之间触发，纵向等距仅在同一垂直带（水平投影重叠或水平间距 `<= 120px`）内触发，避免跨行不相关节点产生杂乱标尺干扰。
   - 优先保留更近的吸附偏移（边对齐 vs 等距吸附在 `<= 5px` 内取 `|delta|` 更小者，若相等则同时展示对齐线与等距标尺），松手或按 `Alt` 立即清空标尺。
2. **单一紧凑「排版 ▾」入口 + 独立浮层**：
   - 在 `nodeSelection.length >= 2` 且 `visibility.secondaryInline` 为真时，保留内联「水平居中」「垂直居中」快捷按钮，仅紧随其后增加一个约 `54px` 宽的「排版 ▾」按钮，展开独立的 `selection-layout-popover`（与 `selection-more-popover` 互斥打开，按 `Escape` 或点击外部关闭）。
3. **最大包络尺寸统一**：
   - 统一等宽 / 等高 / 等尺寸取当前选中节点中的最大宽度与最大高度作为目标尺寸，防止较长文案卡片被压窄导致文字截断。

## Risks / Trade-offs

- **画布大图密集节点性能**：拖拽期间等距匹配对同带静止节点按坐标排序后仅检查相邻节点对（复杂度 `O(K log K)`，`K` 为同带节点数），配合既有 `requestAnimationFrame` 合帧调度，零帧率抖动。
