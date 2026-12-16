# Proposal

## Why

Issue #342 的画布和对话中，换行标签会作为文字出现，窄抽屉中的末列和代码难以阅读。画布卡片还需保留文字边距，并在空间足够时利用远景卡片的正文区域。

## What Changes

- 在画布写入和显示时识别无属性 br，保护代码；在 Markdown 语法树中只转换对应 HTML 节点。
- 让表格独立滚动，行内代码优先整体换行，超长标识符优先按语义边界折行。
- 约束卡片文字宽度，消除 React 换行样式冲突；远景大卡片按空间显示正文。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `agent-panel`: 回复中的安全换行、表格滚动和行内代码折行。
- `canvas-rendering`: 卡片文本换行、边缘和远景多行显示。

## Impact

修改 normalizeLabel、ElementView、MarkdownText 及其独立样式和测试。沿用现有工具入口、导出契约和数据类型。
