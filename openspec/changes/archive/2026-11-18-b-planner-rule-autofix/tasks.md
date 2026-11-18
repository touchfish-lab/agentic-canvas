# 任务清单: b-planner-rule-autofix

> 关联 Issue: #108 · 负责人: `mengh04 × B线`

## 1. Issue 与分支准备

- [x] 1.1 创建 B 线优化 Issue 并基于最新 `origin/main` 切出特性分支 `fix/b-planner-rule-autofix`
- [x] 1.2 编写 `b-planner-rule-autofix` OpenSpec 工件并通过严格校验

## 2. 规划器五类体检修复对接实现

- [x] 2.1 在 `src/agent/runtime/mock-planner.ts` 为 `computeMissingConnections` 增加 `preferSelection` 参数并在 `isolated-node` 自动修复中扫描全图自由图形
- [x] 2.2 扩展 `mock-planner.ts` 对五类 `rule-engine.ts` 修复提示词识别并新增 `duplicate-content` 自动序号区分修复
- [x] 2.3 孤立节点自动修复只连接孤立端点，避免桥接两个本来各自连通的集群（含回归用例）
- [x] 2.4 收窄体检提示词正则为规则引擎固定建议句式，避免劫持带选区的显式连线/排布指令，并为重复文案后缀增加防撞名顺延与选区锁定回归用例

## 3. 测试、文档与门禁验证

- [x] 3.1 在 `src/agent/runtime/__tests__/mock-planner.test.ts` 补充 `hierarchy-disorder` + `duplicate-content` 提示词原位修复用例，并验证 `c-insights-workbench.integration.test.tsx` 与全量测试通过
- [x] 3.2 同步更新 `docs/B-RUNTIME-AND-PARITY.md`，完成禁用词扫描与全套 CI 校验并提交 PR
