## Why
#308 要求引入 Motion。命令面板、确认框、设置和快捷键帮助共享弹窗原语，适合集中维护入场反馈。
## What Changes
引入 motion，替换共用弹窗和遮罩的 CSS 入场。保留同步关闭、焦点管理及其他浮层动画。
## Capabilities
### New Capabilities
- `dialog-motion`: 工作台弹窗入场及减弱动态效果。
### Modified Capabilities
无。
## Impact
影响 UI 弹窗原语、设置遮罩、样式、测试与 npm 依赖。
