## ADDED Requirements

### Requirement: 多入口可达的 Mermaid 双向转换工作台与模态焦点隔离

工作台必须（MUST）在顶栏「更多画布操作」菜单（`data-testid="canvas-more-mermaid-item"`）、统一指令栏 `+` 上下文菜单（`data-testid="ctx-action-mermaid"`）、命令面板（`Ctrl/Cmd+K`）以及 `.mmd` / `.mermaid` 文件导入链路中提供打开 Mermaid 双向转换工作台弹窗（`data-testid="mermaid-studio-modal"`）的入口；弹窗打开期间必须（MUST）通过 `registerModalLayer` 隔离底层画布快捷键与焦点，支持 `Escape` 关闭并将焦点归还触发入口，且弹窗内文本框严禁挂载 `data-agent-input` 属性。

#### Scenario: 从顶栏更多菜单或指令栏打开 Mermaid 工作台并保持模态隔离

- **WHEN** 用户点击顶栏「更多画布操作」中的「Mermaid 双向转换」（或指令栏 `+` 菜单中的对应项）打开工作台弹窗，并在弹窗编辑器内编辑代码或按 `Escape`
- **THEN** 分栏工作台弹窗正常呈现源码编辑区、示例模板切换与实时矢量拓扑预览，全页 `textarea[data-agent-input]` 仍保持唯一，按 `Escape` 可安全关闭弹窗而不误删或改动底层画布选区
