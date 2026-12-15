## Context
#201 已提供稳定的虚影 key，AI 回执提供本次新增 ID。
## Goals / Non-Goals
让生成顺序可见，不延迟真实事务，不改变静态布局、交互和导出。
## Decisions
使用稳定 ref 在挂载时启动 Motion，SVG pathLength 归一化描边，回执沿真实连线路径描亮并淡出。限制批量错峰时间。清理随组件卸载。
## Risks / Trade-offs
快速返回时虚影可能提前卸载，由回执补充反馈。系统减弱动态效果或缺少动画 API 时保持静态。
