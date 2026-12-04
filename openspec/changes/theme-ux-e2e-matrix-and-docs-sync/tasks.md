# 任务清单：theme-ux-e2e-matrix-and-docs-sync

> 关联 Issue：#141 · 负责人：`mengh04`

## 1. OpenSpec 规格先行

- [x] 1.1 创建 GitHub Issue `#141` 并切出分支 `chore/theme-ux-e2e-matrix-and-docs-sync`
- [x] 1.2 创建 `theme-ux-e2e-matrix-and-docs-sync` OpenSpec 四件工件并通过严格校验

## 2. 扩充真机 E2E 功能追踪矩阵（36 → 40 项）

- [x] 2.1 在 `e2e/helpers/feature-matrix.ts` 注册 `F2.8`、`F2.9`、`F2.10`、`F4.8` 并同步 `scripts/verify-feature-matrix.ts` 注释
- [x] 2.2 在 `e2e/specs/f2-viewport-workbench.spec.ts` 新增 `@F2.8`、`@F2.9`、`@F2.10` 真机 Playwright 用例
- [x] 2.3 在 `e2e/specs/f4-f5-agent-preview-audit-undo.spec.ts` 新增 `@F4.8` 真机 Playwright 用例

## 3. 全项目文档与演示彩排指南同步

- [x] 3.1 同步更新 `README.md` 与 `AGENTS.md` 中的核心特性、40/40 功能矩阵与当前里程碑现状
- [x] 3.2 同步更新 `docs/QA-AND-EVAL-FRAMEWORK.md` 中的 40/40 E2E 功能矩阵明细
- [x] 3.3 升级 `docs/M4-ACCEPTANCE-AND-DEMO.md` 录屏前检查与应用内热配、展示页、主题、专注模式、就地微调、Steering/删库保护彩排脚本

## 4. 全量校验与交付

- [x] 4.1 本地全量通过 `openspec validate --all --strict`、`lint`、`format:check`、`typecheck`、`npm test`、`eval:mock`、`build`、`build:server`、`test:matrix`、`test:e2e`、`test:gaps`
- [x] 4.2 勾选全部任务、确认 `src/shared/` 零改动、推送分支并创建关联 `#141` 的 PR
