## ADDED Requirements

### Requirement: 离线智能规划器完整对接五类单源规则体检修复
当离线智能规划器 `createSmartMockPlanner` 收到工作台顶栏或用户发出的五类 `inspectCanvasDocument` 体检修复提示词（`isolated-node`、`overlapping-elements`、`hierarchy-disorder`、`duplicate-content`、`unnamed-shape`）时，必须（MUST）调用 `inspect_canvas` 并针对性执行原位修复工具（全图自由图形 `connect_elements`、坐标 `arrange_elements`、空白与重复文案 `update_elements`）及复检校验，不因先前选中子集元素而遗漏画布上的其余孤立图形；`connect_elements` 只连接至少一端为孤立节点的相邻图形，不得（MUST NOT）在两个本来各自连通的集群之间新增桥接连线，且不得（MUST NOT）劫持用户带选区的普通连线或排布指令。

#### Scenario: 选区锁定子集时点击体检修复仍联通全图孤立图形并去重重排
- **WHEN** 画布同时存在双向环路、重复文案图形以及未进入当前选区的孤立图形，且用户发出 `rule-engine.ts` 生成的 `hierarchy-disorder` 修复建议
- **THEN** 规划器执行 `inspect_canvas` 后调用 `connect_elements` 联通全图孤立图形（不桥接既有集群）、调用 `arrange_elements` 重排位置并调用 `update_elements` 为重复副本追加不与既有元素重名的区分序号后缀

#### Scenario: 带选区的显式连线与排布指令不被体检分支劫持
- **WHEN** 画布存在 3 个未连线的自由图形且用户仅选中其中 2 个，并发出带工具名的显式排布或连线指令（如“用 `arrange_elements` 纵向排布选中节点”或“帮我用 `connect_elements` 连接选中节点”）
- **THEN** 规划器直接路由至选区排布或选区连线分支，不调用 `inspect_canvas`，也不排布或连接选区外的第 3 个图形
