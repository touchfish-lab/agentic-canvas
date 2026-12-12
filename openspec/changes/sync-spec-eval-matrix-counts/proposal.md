# 同步主规格库中的评测与矩阵计数

## 背景与目标

#194 从 Golden 评测中移除 `w1-06-launch-poster`，Golden 题数由 36 降为 35，扰动集随之由 108 降为 105；功能追踪矩阵已增长到 69/69。主规格库仍保留 `36 项 / 36 题 / 108 题 / 40 项` 的旧口径，与当前实现、README 与归档 change 不一致。

本 change 只同步规格文本，不改产品代码、评测用例或历史归档。

## 变更内容

- `project-scaffold`：文档一致性 Scenario 改为 69 项矩阵、35 题 Golden / 105 题扰动。
- `agent-runtime`：Mock 评测基线 Scenario 改为 35 题。
- `review-hardening-and-qa-eval`：把带计数的 Requirement 标题改为不绑计数的稳定标题；矩阵与评测计数改为 69/69 与 35 题；40 项 Requirement 正文改为 69 项。
- 直接更新 `review-hardening-and-qa-eval` 的 `## Purpose`：OpenSpec 归档会保留既有 Purpose，不随 delta 同步，因此该行单独修正。

## 影响

- 规格：3 个 capability。
- 代码 / 测试：无。
- 依赖：PR #224 已把 README / AGENTS / QA 文档改为 35/105，本 change 与之对齐。
