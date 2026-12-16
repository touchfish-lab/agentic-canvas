## ADDED Requirements

### Requirement: Tailwind CSS v4 与 Radix UI 原语兼容原有视觉与无障碍契约
工作台 SHALL 在保留既有样式表与 8 套声明式主题预设的前提下，通过 Tailwind CSS v4 分层导入与支持 `unstyled` 模式的 Radix UI / shadcn 原语组件提供一致的无障碍语义与键盘交互。

#### Scenario: 原语与原有样式共存
- **WHEN** 界面渲染使用 `unstyled` 模式的对话框、标签页、开关、快捷键键帽、按钮或分割线原语
- **THEN** 元素由既有主题变量与样式类名完整控制外观，且不引入额外玻璃模糊或主题偏差

#### Scenario: 设置弹窗与确认弹窗的键盘焦点与关闭行为
- **WHEN** 用户按下 `Escape` 关闭设置弹窗，或在设置弹窗内打开确认弹窗后按下 `Escape`
- **THEN** 单独打开时设置弹窗正确关闭并归还焦点，叠开确认弹窗时仅关闭确认弹窗且保持设置弹窗打开

#### Scenario: 独立提示和开关
- **WHEN** 用户聚焦未显式包裹 Provider 的 Tooltip 触发器并操作设置开关
- **THEN** 提示可被辅助技术读取，开关与滑块状态同向变化

#### Scenario: 主题变量兼容
- **WHEN** 用户切换八套工作台主题
- **THEN** Tailwind 内联令牌指向当前主题的背景、正文与强调色变量
