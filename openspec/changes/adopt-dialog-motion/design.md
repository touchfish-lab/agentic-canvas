## Context
Radix 负责挂载和焦点；设置窗口以 `position: fixed` + `inset: 0` + `margin: auto` 居中，不能被 `transform` 覆盖。
## Goals / Non-Goals
四个入口共享动画，画布和独立菜单保持原状。
## Decisions
使用 motion/mini 调用 Web Animations，独立 scale 与 opacity 不覆盖定位。仅在挂载时启动，不等待退场。系统减弱动态效果或缺少 `element.animate` 时直接显示。

入场经 `src/lib/motion.ts` 的 `playOnMount` 按 DOM 节点幂等登记（WeakMap，#314 抽取为与流程动效共用的工具）：React 19 StrictMode 开发态的 ref attach→cleanup→attach、父组件传入不稳定回调 ref 造成的重绑，都复用同一次播放而不重播；cleanup 延迟到微任务，未被重新绑定（真正卸载）时才取消动画。
## Risks / Trade-offs
移除共用弹窗原有 CSS 动画绑定，避免叠加。浏览器支持 `element.animate` 但不支持独立 `scale` 属性时只播放淡入，最终状态不受影响。以浏览器验证实际播放与重开，以 jsdom 单测覆盖 StrictMode 与 ref 重绑不重播。
