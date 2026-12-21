## Why

项目代码已全面封网，`#383` 已合入 `main`，《软件工程》复用材料已迁移至独立分支 `software-engineering`（PR `#384` 已重定目标分支）。当前 `main` 仍残留 `docs/course/` 与软工入口，`README.md` 为旧简版，缺少课程设计汇报方案文档，且 `#383` 复验记录仍有两处小措辞与资产清单链接待补齐。

## What Changes

- 归档已合入的 `refine-showcase-film` 变更，在 `main` 上纯化文档边界：移除 `docs/course/` 及现行文档中指向《软件工程》材料的入口（历史归档与 `docs/history/` 保留原文）。
- 全面重写 `README.md` 为完整开源项目主页风格，主推产品能力与课程设计（项目初衷）交付入口。
- 新增 `docs/PRESENTATION.md`，沉淀课程设计答辩节奏、现场真实模型复演剧本、三级兜底预案、10 页口播提纲与高频 Q&A（不新建 PPTX）。
- 对齐 `docs/PROJECT-REPORT.md` 复验起始条件表述，并在 `docs/VERIFICATION.md` 增补 `course-design-2026-12-20` Release 资产与 `SHA256SUMS.txt` 校验清单，移除软工尾部说明。

## Capabilities

### Modified Capabilities

- `project-scaffold`：更新课题验收入口与交付材料要求，明确 `main` 仅承载产品与课程设计交付，并提供课程设计汇报方案入口。

## Impact

仅涉及文档、README 与 OpenSpec 规格；不修改 `src/`、测试代码、依赖锁文件、`docs/PROJECT_BRIEF.md`、`docs/history/` 正文或媒体文件。
