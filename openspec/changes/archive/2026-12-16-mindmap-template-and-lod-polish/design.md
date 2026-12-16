# Design: mindmap-template-and-lod-polish

## 1. 通用思维导图模板 `mindmap`

### 1.1 数据结构（`src/canvas/layout/types.ts`）

```ts
export interface MindmapNode {
  readonly label: string
  readonly detail?: string
  readonly children?: readonly MindmapNode[]
}

export interface MindmapSpec {
  readonly template: 'mindmap'
  readonly title: string
  readonly subtitle?: string
  readonly root: string
  readonly layout?: 'balanced' | 'right'
  readonly branches: readonly MindmapNode[]
}
```

校验约束（`src/canvas/layout/validate.ts`）：
- `title`：必填，1–80 字；`subtitle`：可选，1–100 字；
- `root`：必填，1–40 字；
- `layout`：可选，仅 `'balanced' | 'right'`，默认 `'balanced'`；
- `branches`：2–10 个一级分支，同层 `label` 去重（1–40 字），可选 `detail`（1–120 字），可选递归 `children`（最多再嵌套 2 层，即总深度 ≤ 3，单父节点最多 6 个子节点，全树总节点数 ≤ 48，避免 1200×800 画布过度拥挤）。

### 1.2 布局算法（`src/canvas/layout/mindmap.ts`）

逻辑画布仍遵循既有 `1200×800` 安全区（四边留 `>= 24px` 边距）：
- **标题区**：顶部居中展示 `title`（26px 加粗，不硬编码深墨色以适配深浅主题）与可选 `subtitle`（13.5px，透明度 0.72）。
- **核心节点**：现代圆角胶囊矩形（深石板底 `#1e293b`、浅白文字 `#f8fafc`、`borderRadius: 20`），替代笨重大椭圆。
- **双翼模式（`balanced`）**：
  - 按子树叶子权重将一级分支均衡分到右翼与左翼；
  - 若分支含 `children`：一级分支卡片（柔和色调填充 + 同色细描边）展开到二级白底轻描边子节点（若有三级节点则自动以紧凑要点行汇入或向右/左展开，确保严格零重叠与安全边距内）；
  - 若分支无 `children`：一级分支卡片自动获得更宽版幅，结合文本视觉宽度估算行高，完整呈现 `label` 与 `detail` 而不被压扁。
- **向右展开模式（`right`）**：根节点靠左，右侧完整横向空间展开最多 3 级层级树，适合纯层级树或深层级结构。
- **连线**：使用 `style: { stroke: branchPalette.line, strokeWidth, arrowEnd: false, pathStyle: 'bezier' }`，锚点按左右翼分别选用 `right -> left` 或 `left -> right`。

## 2. 平滑三次贝塞尔连线渲染（`connectorPath.ts` & `ElementView.tsx`）

- 在 `src/canvas/renderer/connectorPath.ts` 新增 `cubicBezierConnectorPath(from, to, fromAnchor, toAnchor)` 与 `cubicBezierMidpoint(...)`；
- 当 `connector.style.pathStyle === 'bezier'` 时，渲染层直接用起止端点生成水平/垂直方向平滑三次贝塞尔 S 曲线（控制点沿锚点外法向偏移，避免多条连线叠成一条垂直硬支架），且完全向后兼容既有折线连线与 SVG/PNG 导出。

## 3. `product-mindmap` 视觉与留白修复

- 保持 `product-mindmap` 面向「产品结构 + 规格参数卡」场景并兼容全部既有单测与 `e2e/specs/scene-frame.spec.ts`；
- 右侧参数卡高度改为按实际内容（标题 + 可选简介 + 参数行 + 可选适合人群 + 可选结论胶囊）动态计算并居中对齐，消除中间 ~200px 空白洞；
- 对 `intro` / `suitableFor` / `conclusion` 做文本换行行数估算，留足容器高度，避免被 `fitFontSize` 缩至 9px；
- 升级为与 `mindmap` 统一的协调配色、圆角根节点与平滑贝塞尔连线，同时确保 2 分支场景下左上角 `(8..128, 120..180)` 保持留空以兼容 `scene-frame` E2E 拖拽重排用例。

## 4. LOD 阈值与摘要长度调优（`src/canvas/renderer/lod.ts`）

- `LOD_NEAR_SCALE`：`1.0` → `0.65`（`>= 65%` 显示完整文本，避免常见 `70%–90%` 自动适配视图产生满屏 `…`）；
- `LOD_FAR_SCALE`：保持 `0.35`；
- `LOD_SUMMARY_MAX_CHARS`：`24` → `36`（中景 `35%–64%` 下摘要更自然，不轻易拦腰截断）；
- 同步更新 `src/canvas/__tests__/lod-rendering.test.tsx` 与 `e2e/specs/semantic-zoom-lod.spec.ts`（中景验证点调整为 `50%`）。
