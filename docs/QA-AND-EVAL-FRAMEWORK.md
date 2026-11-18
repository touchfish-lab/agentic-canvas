# 全功能测试与自迭代质量框架说明（Phase 1）

> 关联 Issue：[#112](https://github.com/touchfish-lab/agentic-canvas/issues/112) · OpenSpec：`qa-e2e-and-fuzz-framework`

## 1. 质量防线结构

1. **L1 · 单元/集成测试与 V8 分支覆盖率**：`npm run test:coverage` 对核心纯逻辑层（`src/shared/`、`src/canvas/store.ts`、`invariants.ts`、`collab/lww.ts`、`src/tools/`、`src/agent/context/`）输出精确分支覆盖率。
2. **L2 · 属性基混沌测试（`fast-check`）**：
   - `src/canvas/__tests__/fuzz-invariants.test.ts`：随机生成人机混合创建、连线、更新、删除与 `buildEpisodeRevertPlan` 按轮次撤回序列，验证每一步 `checkStructureInvariants` 恒成立且非关联节点零误伤；
   - `src/canvas/__tests__/fuzz-collab-lww.test.ts`：生成多端窄时间窗并发增删改与连线冲突，以多种随机乱序及重复重传投递给多个独立副本，验证 `ElementLwwTracker` 状态半格 100% 强最终一致收敛。
3. **L3 · 真机 Chromium 100% 功能矩阵 E2E（`@playwright/test`）**：
   - 直接针对独立生产宿主 `build/server/server/index.js` 运行 F1 ~ F8 共 32 个用户可见功能点（见 `e2e/helpers/feature-matrix.ts`），由 `npm run test:matrix` 强制校验 32/32 映射率达 100%。

## 2. 测试自迭代三大机制

1. **体验故障一键转回归快照（Repro Bundle）**：在顶栏「导出 -> 导出故障复现包」或命令面板（`Cmd/Ctrl+K`）一键下载 `.repro.json`，放入 `e2e/fixtures/regressions/` 后即自动纳入 `f9-repro-regressions.spec.ts` 真机回放回归。
2. **混沌反例自动固化**：若随机探索发现破坏不变量或收敛性的反例，自动将最小化 `{ suite, seed, path }` 写入 `src/canvas/__tests__/fuzz-seeds.json`，每次 `npm test` 固定优先回放。
3. **定向变异探针审计**：运行 `npm run test:gaps` 自动检验核心安全守卫在布尔/条件翻转变异下是否被现有断言可靠击杀，消灭“假绿灯测试”。

## 3. 常用命令

```bash
npm run test:matrix    # 校验 32/32 功能追踪矩阵 100% 绑定
npm run test:e2e       # 构建生产宿主并运行全套 Playwright 真机 Chromium E2E
npm run test:coverage  # 采集 Vitest V8 覆盖率摘要
npm run test:gaps      # 输出内核模块未覆盖分支与定向变异探针击杀报告
```
