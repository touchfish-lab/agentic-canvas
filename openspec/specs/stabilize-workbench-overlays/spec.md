# stabilize-workbench-overlays Specification

## Purpose
让用户切换选区时能连续使用工具栏，让提示和改动回执避开主要控件。约束嵌套浮层的键盘焦点，并在关闭时恢复焦点。

## Requirements

### Requirement: 从一个选区切换到另一个时
工作台 SHALL 在从一个选区切换到另一个时，复用工具栏并关闭旧菜单。
#### Scenario: 从一个选区切换到另一个时
- **WHEN** 从一个选区切换到另一个时
- **THEN** 复用工具栏并关闭旧菜单

### Requirement: 悬停左侧工具时
工作台 SHALL 在悬停左侧工具时，提示向右偏移 10px。
#### Scenario: 悬停左侧工具时
- **WHEN** 悬停左侧工具时
- **THEN** 提示向右偏移 10px

### Requirement: 展示回执时
工作台 SHALL 在展示回执时，按实测宽高避让顶部工具条和抽屉。
#### Scenario: 展示回执时
- **WHEN** 展示回执时
- **THEN** 按实测宽高避让顶部工具条和抽屉

### Requirement: 打开和关闭嵌套浮层时
工作台 SHALL 在打开和关闭嵌套浮层时，焦点受最上层约束并能恢复，拖动调宽时停用过渡。
#### Scenario: 打开和关闭嵌套浮层时
- **WHEN** 打开和关闭嵌套浮层时
- **THEN** 焦点受最上层约束并能恢复，拖动调宽时停用过渡

### Requirement: 按压可用按钮时
工作台 SHALL 在按压可用按钮时，轻微缩放且禁用按钮使用不可用光标。
#### Scenario: 按压可用按钮时
- **WHEN** 按压可用按钮时
- **THEN** 轻微缩放且禁用按钮使用不可用光标
