## Context
#201 已提供稳定的虚影 key，AI 回执提供本次新增 ID。#311 引入 motion/mini 驱动共用弹窗入场。
## Goals / Non-Goals
让生成顺序可见，不延迟真实事务，不改变静态布局、交互和导出。
## Decisions
使用稳定回调 ref 在挂载时启动 Motion，SVG pathLength 归一化描边，回执沿真实连线路径描亮并淡出。回执描亮最多复制 48 条连线，每条错峰 80ms、延迟上限 0.48s、单条 0.72s，总时长不超过 1.2s；按下指针即清除。

弹窗、虚影与回执描亮共用 `src/lib/motion.ts` 的 `playOnMount`：同一节点 + 同一 key 只播放一次，React 19 StrictMode 开发态的 ref 重复绑定与不稳定 ref 都不重播；cleanup 延迟到微任务，只有真正卸载或 key （回执的新建 ID 列表）变化时才取消动画并移除临时路径。
## Risks / Trade-offs
快速返回时虚影可能提前卸载，由回执补充反馈。系统减弱动态效果或缺少动画 API 时保持静态。临时描亮路径只挂在回执层，回执结束卸载时随层一并移除，不进入导出。
