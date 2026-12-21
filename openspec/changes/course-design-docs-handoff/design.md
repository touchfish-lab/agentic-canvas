## Context

`main` 在历史开发过程中曾同时存放课程设计交付与《软件工程》复用材料（`docs/course/`），导致答辩与验收入口混杂。现已基于合入 `#383` 后的基线切出独立分支 `software-engineering` 承接全部软工交付，`main` 回归项目最初的课程设计主线。

## Goals / Non-Goals

- 让 `main` 成为干净的「开源产品 + 课程设计交付」单一主线，不混入《软件工程》现行交付目录。
- 重写 `README.md`，用真实的复验截图、架构图与分层导航清晰呈现系统能力与验收路径。
- 固化课程设计答辩文档 `docs/PRESENTATION.md`，覆盖时长分配、现场复演脚本、兜底预案与 Q&A。
- 不修改任何源码、依赖、媒体资产、原始课题或历史归档原文；不新建 PPTX。

## Decisions

- **目录隔离**：直接从 `main` 移除 `docs/course/`（完整历史与最新版本保留在 `software-engineering` 分支），同步更新 `README.md`、`docs/README.md`、`AGENTS.md` 和 `docs/VERIFICATION.md`。
- **历史保留**：`docs/history/` 与 `openspec/changes/archive/` 按历史原文保留，不篡改既有过程证据。
- **汇报形态**：以 Markdown 文档 `docs/PRESENTATION.md` 承接课程设计汇报与现场演示脚本，便于评审与团队协作核对，不引入二进制 PPTX。

## Risks / Trade-offs

- 移除 `docs/course/` 后，任何残留指向 `docs/course/` 的本地链接都会导致 `npm run test:docs` 失败；通过全仓检索与脚本校验确保零断链。
