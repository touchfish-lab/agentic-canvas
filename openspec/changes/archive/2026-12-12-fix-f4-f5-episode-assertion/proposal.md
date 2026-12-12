# 修复 @F4.1/@F4.2/@F4.4 用例在 #197 折叠交互下的 column 断言

## Why

main 的 `f4af10d0` push CI run 48803039237 与 `9ea42dce` 的 run 48800589935 均因 `e2e/specs/f4-f5-agent-preview-audit-undo.spec.ts` 第 45 行 `await expect(workbench).toContainText('column')` 超时失败，而前 13 项门禁全绿；#197（PR #207）把执行记录改为按轮折叠后，结果原文与入参摘要默认折叠，`useAgentHarness` 的入参摘要还会截断 `"layout":"column"`，因此宽泛英文子串断言已与产品交互不一致，属于测试侧失配而非产品回归（issue #220）。需要把断言升级为显式结构化验收，恢复真机 E2E 门禁的可信度。

## What Changes

- 把 `@F4.1 @F4.2 @F4.4` 用例第 4 步改为：等待整理轮次的 `exec-episode-summary` 出现（按摘要文本定位，不假设只读轮次产生摘要）与 `data-expanded` 稳定 → 显式展开该轮 → 断言 `arrange_elements` 卡片与 4 个 affectedIds 引用 Chip → 显式展开 `exec-result` / `exec-params` 并断言 `已按 column 整理 4 个元素` 或 `"layout":"column"` → 追加画布「同 x 不同 y」纵向排列结构化断言。
- 新增 E2E helper 的稳定等待/展开逻辑（不改产品行为、不使用 `waitForTimeout`、不降低断言强度）。
- 新增单元测试守卫「折叠默认态 → 显式展开 → 结构化结果」的契约，并在 `agent-panel` 规格增量里补充对应 Scenario 说明。
- 不改 `src/shared/`、不改 Mock planner / 内置工具结果 / `ExecutionLog` / `sessionView` / `useAgentHarness` 的产品行为；不在本地运行真机 Playwright E2E。

## Capabilities

### New Capabilities

（无）

### Modified Capabilities

- `agent-panel`: 补充「按需展开后结构化结果可追溯」的 Scenario：折叠态不暴露结果原文、展开轮次与 `exec-result` 后可精确读到 `arrange_elements` 的布局结果，展开 `exec-params` 可读到入参摘要（可能被截断时不作为唯一依据）。
- `review-hardening-and-qa-eval`: 补充「真机 E2E 断言 MUST 与折叠交互契约一致」的要求与 Scenario，禁止以宽泛英文子串或固定睡眠作为折叠态验收手段。

## Impact

- 代码：`e2e/specs/f4-f5-agent-preview-audit-undo.spec.ts`、`e2e/helpers/workbench.ts`（仅等待 helper）、新增 E2E 断言契约单测文件。
- 规格：`openspec/changes/fix-f4-f5-episode-assertion/specs/agent-panel/spec.md` 与 `specs/review-hardening-and-qa-eval/spec.md`。
- 门禁：本地非真机门禁全跑；真机 E2E 只由 PR 的 CI 执行；`npm run test:matrix` 须保持当前 63/63 COVERED（若 main 前进按最终实际 @F 项数同步核对）。
