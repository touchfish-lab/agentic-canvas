## 1. 分支隔离与文档清理

- [x] 1.1 归档已合入的 `refine-showcase-film` 变更，将完整课程设计资料保存至独立分支 `course-design`。
- [x] 1.2 从 `main` 移除 `docs/course/`、`docs/history/`、`docs/PROJECT_BRIEF.md`、`docs/PROJECT-REPORT.md`、`docs/ACCEPTANCE.md`、`docs/VERIFICATION.md`，并将 4 张运行效果图迁移至 `docs/assets/showcase/`。

## 2. 开源主页重写与校验收口

- [x] 2.1 重写纯开源项目主页风格 `README.md`，并同步去课题化更新 `docs/README.md`、`docs/DEMO.md`、`docs/SETUP.md`、`docs/AGENT-ARCHITECTURE.md`、`docs/QA-AND-EVAL-FRAMEWORK.md`、`AGENTS.md`、`.github/ISSUE_TEMPLATE/`、`openspec/config.yaml` 与 `package.json` 描述。
- [x] 2.2 运行本机非真机全套校验（格式化、lint、类型检查、文档检查、单测、离线评测、两端构建、功能矩阵与 `openspec validate --all --strict`），归档本变更并确认零断链且零源码改动。
