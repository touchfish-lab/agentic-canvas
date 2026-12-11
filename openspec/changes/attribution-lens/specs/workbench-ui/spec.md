## MODIFIED Requirements

### Requirement: 主题样式表与质量文档不得残留重复规则块或过期矩阵计数
`src/app/styles/themes.css` 中「8. 深色作用域遗留组件对比度对齐」规则块 MUST 保持唯一定义；`AGENTS.md` 与 `docs/QA-AND-EVAL-FRAMEWORK.md` 中的 E2E 功能追踪矩阵计数 MUST 与当前 64/64 实际覆盖项保持一致。

#### Scenario: 主题样式表不存在重复的深色遗留组件对齐规则块
- **WHEN** 检视 `src/app/styles/themes.css` 全文
- **THEN** 「8. 深色作用域遗留组件对比度对齐」节仅出现 1 次，且深色主题对比度真机 E2E 用例保持全过

#### Scenario: 仓库质量与协作文档中的矩阵计数同步为 64/64
- **WHEN** 检索 `AGENTS.md`、`README.md` 与 `docs/` 目录中的 E2E 功能追踪矩阵计数描述
- **THEN** 不再出现过期的 `40/40` 或 `40 项` 计数，`AGENTS.md` 与 `docs/QA-AND-EVAL-FRAMEWORK.md` 均准确反映当前 64/64 覆盖规模
