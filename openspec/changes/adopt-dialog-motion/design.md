## Context
Radix 负责挂载和焦点，设置窗口依赖 transform 居中。
## Goals / Non-Goals
四个入口共享动画，画布和独立菜单保持原状。
## Decisions
使用 motion/mini 调用 Web Animations，独立 scale 与 opacity 不覆盖定位。仅在挂载时启动，卸载时取消，不等待退场。系统减弱动态效果或缺少动画支持时直接显示。
## Risks / Trade-offs
移除共用弹窗原有 CSS 动画绑定，避免叠加。以浏览器验证实际播放与重开。
