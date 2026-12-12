## 1. 规格增量

- [x] 1.1 编写 `project-scaffold` / `agent-runtime` / `review-hardening-and-qa-eval` 的 delta，计数改为 69 项、35 题 Golden、105 题扰动
- [x] 1.2 直接修正 `review-hardening-and-qa-eval` 的 Purpose 旧计数

## 2. 校验与交付

- [x] 2.1 运行 `openspec validate sync-spec-eval-matrix-counts --strict` 与 `openspec validate --all --strict`
- [ ] 2.2 提交 PR，关联 #230 与 #224；合入后归档本 change
