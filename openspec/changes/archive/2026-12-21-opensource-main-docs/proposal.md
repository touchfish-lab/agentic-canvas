## Why

项目代码已全面封网，为将 `main` 打造为干净的独立开源项目主线，现已把《软件工程》课程资料拆分至独立分支 `software-engineering`，并把课程设计全部汇报与验收资料拆分至独立分支 `course-design`。`main` 仅保留完整可运行的开源产品代码与纯技术/产品文档。

## What Changes

- 归档已合入的 `refine-showcase-film` 变更。
- 从 `main` 移除全部课程/课题专属文档与历史开发过程目录（`docs/course/`、`docs/history/`、`docs/PROJECT_BRIEF.md`、`docs/PROJECT-REPORT.md`、`docs/ACCEPTANCE.md`、`docs/VERIFICATION.md`），完整版本分别保留在 `software-engineering` 与 `course-design` 分支。
- 将 4 张真实模型运行效果图规范至 `docs/assets/showcase/`，供开源主页展示。
- 全面重写 `README.md` 为独立开源项目主页风格，并同步去课题化更新 `docs/README.md`、`docs/DEMO.md`、`docs/SETUP.md`、`docs/AGENT-ARCHITECTURE.md`、`docs/QA-AND-EVAL-FRAMEWORK.md` 与 `AGENTS.md`。

## Capabilities

### Modified Capabilities

- `project-scaffold`：移除 `main` 主线对课程/课题交付目录的绑定要求，强化开源 `README.md` 与现行技术文档链接、脚本一致性及真实能力说明。

## Impact

仅涉及文档、媒体截图目录重命名与 OpenSpec 规格；不修改 `src/`、`e2e/`、`evals/`、`scripts/`、`package.json` 或视频媒体文件。
