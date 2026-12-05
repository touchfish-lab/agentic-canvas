## ADDED Requirements

### Requirement: 模态弹窗打开期间撤销与重做快捷键被忽略

页面存在打开的模态弹窗（`role="dialog"` 且 `aria-modal="true"`）时，`Ctrl/Cmd+Z` 与 `Ctrl/Cmd+Shift+Z` 必须（MUST）被忽略，撤销栈与重做栈必须（MUST）保持不变，且不得因事件目标不是元素节点而抛出异常；弹窗关闭后这两个快捷键必须（MUST）恢复生效。

#### Scenario: 确认弹窗打开时按 Ctrl+Z 与 Ctrl+Shift+Z 撤销栈不变

- **WHEN** 画布存在可撤销与可重做历史，确认弹窗打开后用户按 `Ctrl/Cmd+Z` 与 `Ctrl/Cmd+Shift+Z`
- **THEN** 画布文档不变，撤销与重做按钮的可用状态不变；关闭弹窗后再按 `Ctrl/Cmd+Z` 可正常撤销
