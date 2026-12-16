## Context

破冰卡底部已经有三个模板链接，testid 为 `template-flow`、`template-architecture`、`template-mindmap`。多处单测和 E2E 依赖它们。`TemplatePreview` 之前是三张写死的线框，而且没有被引用。

## Goals / Non-Goals

- **Goals**：让用户在套用前看到模板长什么样，并能从更多蓝图里开局。
- **Non-Goals**：
  - 不改已有三个模板的元素和坐标。
  - 不改 Agent 的 `create_scene` 场景模板。
  - 不改 `src/shared/`，不新增依赖。

## Decisions

1. **画廊是可选入口**。只有传入 `onOpenTemplateGallery` 才渲染「更多模板…」，三个内联链接保持原样。
2. **缩略图读真实元素**。`TemplatePreview` 调用 `createTemplateElements`，按包围盒适配 viewBox。颜色用主题变量，不把模板里的固定色画进缩略图。
3. **新蓝图先满足体检**。图形都有文案且不重复，坐标落在 1200×800 内，连线要么整体向右、要么在纵向占多数时向下，避免一创建就弹出体检胶囊。
4. **焦点**。画廊登记到既有模态层栈。Escape 只关闭最上层，关闭后焦点回到入口按钮。套用仍走 `handleUseTemplate`，所以主题色和一次撤销与内联链接一致。

## Risks / Trade-offs

- **缩略图里的字会很小**。预览优先表达形状和连线的相对位置，文字留在卡片标题上。
- **思维导图的连线有向左也有向右**。左右数量相同，现有流向规则不会把它判成逆序；这次不改它的坐标。

画廊以 F2.15 独立追踪。沿用既有矩阵变更方式，同步项目脚手架、工作台及 QA 规格中的当前计数，不改动归档记录。
