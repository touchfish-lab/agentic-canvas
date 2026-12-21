## 1. 归档与纯化边界

- [x] 1.1 归档已合入的 `refine-showcase-film` 变更并同步主规格库。
- [x] 1.2 从 `main` 移除 `docs/course/`，清理 `docs/README.md`、`AGENTS.md`、`docs/VERIFICATION.md` 中的软工现行引用，保留历史归档原文。

## 2. README、汇报方案与校验收口

- [x] 2.1 全面重写 `README.md` 为开源主页风格，突出产品与课程设计（项目初衷）交付入口。
- [x] 2.2 新增课程设计汇报方案 `docs/PRESENTATION.md`，同步补齐 `docs/PROJECT-REPORT.md` 起始条件表述与 `docs/VERIFICATION.md` 发布资产/校验清单。
- [x] 2.3 运行本机非真机全套校验与 `openspec validate --all --strict`，确认零断链、零格式错误且无 `src/` 改动。
