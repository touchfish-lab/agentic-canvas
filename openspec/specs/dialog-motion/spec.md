# dialog-motion Specification

## Purpose
TBD - created by archiving change adopt-dialog-motion. Update Purpose after archive.

## Requirements

### Requirement: 工作台弹窗入场
工作台共用弹窗 SHALL 通过 Motion 在挂载时淡入并从 0.97 缩放到原尺寸，遮罩淡入，均为 150ms。
#### Scenario: 打开与重新打开
- **WHEN** 用户打开、关闭并重新打开命令面板
- **THEN** 每次打开播放一次入场，输入时不重播，关闭同步移除遮罩
#### Scenario: 开发态 StrictMode 与 ref 重绑
- **WHEN** 弹窗在 React StrictMode 下挂载，或父组件在重渲染时传入新的回调 ref
- **THEN** 同一弹窗节点仍只播放一次入场，节点真正卸载后才取消动画
#### Scenario: 减弱动态效果
- **WHEN** 系统开启减弱动态效果或浏览器缺少动画支持
- **THEN** 直接显示最终状态，键盘操作与关闭行为保持可用
