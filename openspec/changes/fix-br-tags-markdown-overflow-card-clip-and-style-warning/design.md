# Design

## Context

画布创建、更新以及 LOD 展示共用 normalizeLabel。回复通过 react-markdown 加载 GFM，现有全局样式将 table 设为 block。卡片在 foreignObject 中使用 flex 和内联换行样式。

## Goals / Non-Goals

保留文本内容、可复制性、原框位置与导出一致性。范围限定在节点文字与回复显示，不修改输入、画布交互、健康检查或共享类型。

## Decisions

- 在 normalizeLabel 的保护区域之外转换 br；Markdown 交给语法树 HTML 处理器判定，避免全局替换影响代码节点和实体。
- 表格外层承担滚动，内部保持表格布局；行内代码按内容宽度形成独立行内盒，通过 wbr 提供优先折行位置，保持复制文本不变。代码块保持原样。
- 卡片用单列网格限制文字宽度，文字自身控制水平位置；保留 whiteSpace，独立指定折行策略。以可用高度和估算行宽判断远景是否容纳放大后的全文，紧凑节点保留标题。

## Risks / Trade-offs

- 字体宽度随环境变化 → 远景预留空间，在 Chromium 用 Range 验证首字和正文边界。
- 全局样式影响表格滚动 → 组件内限定选择器，浏览器检查真正滚动到末列及外层宽度。
