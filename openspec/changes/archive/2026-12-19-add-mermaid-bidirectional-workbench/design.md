## Context

本仓库画布存储层（`CanvasStore`）对元素 schema 与事务不变量有严格约束（`src/shared/element.ts`、`src/canvas/invariants.ts`）：
1. `ShapeKind` 固定为 `'rectangle' | 'circle' | 'diamond' | 'triangle' | 'hexagon' | 'star'`，禁止改动 `src/shared/`。
2. `ConnectorElement` 必须引用同一文档中已存在的 `fromId` 与 `toId`，且严禁自环（`fromId === toId` 会触发 `StoreInvariantError`）；边文案存储在 `text` 字段，虚线与双向箭头通过 `style.strokeStyle`、`style.arrowStart`、`style.arrowEnd` 表达。
3. 静默体检引擎（`HealthCapsule`）会将巨大的自由外框 `ShapeElement` 判定为重叠或孤立节点，因此 `subgraph` 应以紧凑分组标题 `TextElement` + 子节点聚类布局呈现，而非生成覆盖在子节点上的自由大矩形。

## Goals / Non-Goals

- **Goals**：
  - 提供纯 TypeScript 编写、零第三方重依赖的 Mermaid `flowchart`/`graph` 解析、分层自动布局与逆向序列化引擎。
  - 提供高可读、浅色/深色主题全适配的分栏实时预览双向工作台弹窗（使用 `registerModalLayer` 严格隔离底层快捷键与焦点）。
  - 导入画布走单一 `buildUserCreateTransaction`（节点在前、连线在后），支持单次 `Ctrl/Cmd+Z` 原子撤销并自动平滑适配视口。
- **Non-Goals**：
  - 不修改 `src/shared/` 下的任何公共类型。
  - 首期聚焦最常用的 `flowchart` / `graph` 架构流程图，不覆盖甘特图或饼图等非节点连线图种（遇到非流程图头给出明确中文提示）。
  - 不触碰既有 `export-popover` 的固定 5 子项结构。

## Decisions

1. **形状双向无损映射**：
   - `[文本]` ↔ `rectangle`（`borderRadius: 8`）
   - `(文本)` ↔ `rectangle`（`borderRadius: 18`）
   - `([文本])` ↔ `rectangle`（`borderRadius: 999`）
   - `((文本))` ↔ `circle`
   - `{文本}` ↔ `diamond`
   - `{{文本}}` ↔ `hexagon`
2. **Sugiyama 风格分层拓扑布局与现有内容避让**：
   - 使用 Kahn 拓扑分层（有环图自动破环分层）+ 重心启发式（Barycenter）减少交叉边，根据 `TD/TB/BT/LR/RL` 计算节点坐标并自动按方向设置连线锚点（如 `TD` 用 `bottom -> top`，`LR` 用 `right -> left`）。
   - 追加到非空画布时，自动将新图放置在现有元素包围盒右侧（或下方）留出 `96px` 安全间距的空白区，避免覆盖用户已有作品。
3. **语义节点代号净化**：
   - 序列化输出使用 `N1`、`N2`… 递增代号（绝不输出 `el-id-...`），并在注释头附带画布标题，既符合文档整洁度要求，又严格遵守文案净化红线（`#150`）。

## Risks / Trade-offs

- **复杂手写 Mermaid 容错**：手写 Mermaid 常含 `%%` 注释、`classDef`、`style`、`linkStyle` 等装饰指令或自环边。解析器对样式装饰指令做优雅跳过，对自环边自动忽略并在预览诊断条提示，避免单行装饰语法阻塞整图导入。
