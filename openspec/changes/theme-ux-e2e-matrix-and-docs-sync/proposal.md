# Proposal: 补齐 8 套主题/展示页/专注模式/就地 AI 微调真机 E2E 矩阵（36→40）与全量文档同步

## 为什么做

PR `#138`（归档于 PR `#139`）交付了 8 套声明式主题系统、独立炫彩产品展示页（Showcase）、专注无界模式（Zen Mode）与选中节点就地 AI 微调气泡，但当前存在两处收尾缺口：

1. **真机 E2E 功能追踪矩阵缺口**：`e2e/helpers/feature-matrix.ts` 与 `e2e/specs/` 仍停留在 36 项，缺少对这四项核心用户可见能力的真实 Chromium 端到端回归覆盖（包括画布 SVG 导出与主题色联动、URL `?view=showcase` 进出无损保画布、`Ctrl+Shift+F` 专注无界模式状态恢复、就地 AI 微调气泡提交与响应）。
2. **项目文档与演示脚本滞后**：`README.md`、`AGENTS.md`、`docs/QA-AND-EVAL-FRAMEWORK.md` 仍描述旧的「三态主题」与「36/36 功能矩阵」；`docs/M4-ACCEPTANCE-AND-DEMO.md` 三幕演示彩排脚本尚未纳入应用内热配 Key、Showcase 展示页、8 套主题、专注模式、就地 AI 微调、实时 Steering 与批量删除保护。

## 改动范围

1. **扩充真机 E2E 功能追踪矩阵（36 → 40 项）**：
   - 更新 `e2e/helpers/feature-matrix.ts` 与 `scripts/verify-feature-matrix.ts` 注释，新增 `F2.8`、`F2.9`、`F2.10`、`F4.8` 四项功能注册。
   - 在 `e2e/specs/f2-viewport-workbench.spec.ts` 新增 `@F2.8`、`@F2.9`、`@F2.10` 真机 Playwright 用例。
   - 在 `e2e/specs/f4-f5-agent-preview-audit-undo.spec.ts` 新增 `@F4.8` 真机 Playwright 用例。
2. **全量文档与演示脚本同步**：
   - 更新 `README.md`、`AGENTS.md`、`docs/QA-AND-EVAL-FRAMEWORK.md` 至 8 套主题/展示页/专注模式/就地微调与 40/40 E2E 矩阵现状。
   - 升级 `docs/M4-ACCEPTANCE-AND-DEMO.md` 演示彩排指南，补全最新产品亮点路径与检查项。
3. **OpenSpec 主规格增量更新**：
   - 更新 `specs/review-hardening-and-qa-eval/spec.md`，将功能追踪矩阵基线提升至 40/40。

## 非目标（Non-goals）

- **不修改 `src/shared/`** 或任何运行时业务代码；
- 不在自动化测试或 CI 中引入外部真实大模型 API 依赖。

## 关联

- GitHub Issue: `#141`
- 前置 Issue: `#137`（PR `#138` / `#139`）
- 增量规格：`specs/review-hardening-and-qa-eval/spec.md`
