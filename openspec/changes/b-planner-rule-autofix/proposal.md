# 变更提案: 离线智能规划器完整对接五类规则引擎修复提示词与全图孤立节点联通

## 为什么

1. `src/tools/insights/diagnostics.ts` 已全面复用单源规则引擎 `inspectCanvasDocument`，并在工作台「交由 AI 修复」按钮中触发 `store.setSelection(issue.elementIds)` 与发送 `finding.suggestion`（涵盖 `arrange_elements` / `connect_elements` / `update_elements`、层级流向、重复节点等文本）。
2. 先前合入的 `createSmartMockPlanner` 在体检自动修复分支中尚未匹配 `层级|流向|重复节点|arrange_elements|connect_elements|update_elements` 等提示词，也未处理 `duplicate-content` 自动重命名去重；且 `computeMissingConnections` 在选区已聚焦到环路节点子集时，会跳过画布上的其余孤立节点。

## 目标

- 在 `createSmartMockPlanner` 结构体检与自动修复路由中按固定建议句式精准识别 `rule-engine.ts` 五类 `finding.suggestion` 提示词，同时不劫持带选区的普通连线或排布指令。
- 为 `computeMissingConnections(snapshot, preferSelection)` 增加 `preferSelection = true` 可选参数，在体检自动修复 `isolated-node` 路径传入 `false` 以覆盖全画布自由图形（仅连接孤立端点，不桥接既有连通集群）。
- 增加 `duplicate-content` 修复逻辑：对同类型相同非空文本的自由节点保留首项原名，为其后副本按未被占用的序号补充 `（分支 N）` 后缀。
- 补充对应单元测试并更新 `docs/B-RUNTIME-AND-PARITY.md` 说明，`src/shared/` 保持零改动。

## 范围与非目标

- 范围：`src/agent/runtime/mock-planner.ts`、`src/agent/runtime/__tests__/mock-planner.test.ts`、`docs/B-RUNTIME-AND-PARITY.md`。
- 非目标：不修改 `src/shared/`、`src/tools/`、`src/app/App.tsx` 及 PR #107 归档范围文件。
