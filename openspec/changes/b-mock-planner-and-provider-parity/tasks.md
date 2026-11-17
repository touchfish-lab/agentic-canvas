# 任务清单: b-mock-planner-and-provider-parity

> 关联 Issue: #98 · 负责人: `mengh04 × B线`

## 1. OpenSpec 与分支基线准备

- [x] 1.1 创建 B 线任务 Issue #98 与独立特性分支 `feat/b-mock-planner-and-provider-parity`
- [x] 1.2 编写 `b-mock-planner-and-provider-parity` OpenSpec 四件工件并通过严格校验

## 2. MockRuntime 动态规划扩展与智能路由实现

- [x] 2.1 在 `src/agent/runtime/mock.ts` 增加 `MockTurnPlanner` 与 `planTurn` 支持，保留 `load(script)` 既有静态脚本完全兼容
- [x] 2.2 新增 `src/agent/runtime/mock-planner.ts` 实现 8 类确定性画布意图路由、防重叠坐标计算与工具结果自适应回复
- [x] 2.3 在 `src/agent/runtime/index.ts` 与 `src/app/assembly.ts` 导出并接入默认智能规划器（保持 `src/shared/` 零改动）

## 3. 长会话压缩元素 ID 置顶保真

- [x] 3.1 在 `src/agent/context/compaction.ts` 中实现历史 `el-*` 元素 ID 提取与摘要首行置顶保留

## 4. 自动化测试与交付文档

- [x] 4.1 新增 `src/agent/runtime/__tests__/mock-planner.test.ts` 与 `src/agent/runtime/__tests__/provider-parity.test.ts`（含本地真实 HTTP SSE 双协议服务验证）
- [x] 4.2 补充 `src/agent/context/__tests__/compaction.test.ts` 压缩置顶元素 ID 单元测试
- [x] 4.3 编写 `docs/B-RUNTIME-AND-PARITY.md` 技术文档，并完成禁用词扫描与全量门禁校验后提交 PR
