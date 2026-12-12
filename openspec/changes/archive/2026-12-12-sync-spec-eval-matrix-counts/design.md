## 决策

### 用稳定标题替代带计数的 Requirement 标题

OpenSpec 以 `### Requirement:` 标题匹配主规格。把「E2E 功能追踪矩阵（36 项）、无头评测（36 题）与变异探针（8 个）闭环」直接改名会被当作新需求，因此先 `REMOVED` 旧标题、再 `ADDED` 新标题「E2E 功能追踪矩阵、无头评测与变异探针闭环」，正文写入当前计数。标题不再绑定数字，后续扩题只需改正文。

### Purpose 单独直接修改

`openspec archive` 同步 delta 时保留既有主规格的 `## Purpose`，不会用 delta 覆盖。`review-hardening-and-qa-eval` 的 Purpose 也含 36/108 旧口径，因此在本 PR 直接修正该行；Requirement 变更仍全部通过本 change 追踪。

### 不修改归档 change

`openspec/changes/archive/` 下的历史 proposal/design 保留当时的 36/108 语境，不回写。
