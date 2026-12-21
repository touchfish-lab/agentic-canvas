## Context

仓库此前在 `main` 中混放了开源产品技术文档、课程设计课题交付资料以及《软件工程》课程实验材料。经团队确定，三者通过独立分支彻底隔离：
- `main`：纯粹的独立开源项目（封网代码 + 纯产品与技术文档）
- `course-design`：课程设计专属独立分支（含课题原文、项目报告、汇报方案、六项验收、复验记录与历史里程碑）
- `software-engineering`：《软件工程》专属独立分支（`docs/course/`）

## Goals / Non-Goals

- 让 `main` 具备独立开源项目的完整观感：清晰的产品定位、演示视频与真实运行截图、架构图、快速上手、测试门禁与技术文档导航。
- 彻底清理 `main` 现行文档中的课程、课题、作业、验收单与答辩引用，确保零断链。
- 严守代码封网原则：不修改任何源码、测试代码、脚本或依赖锁文件。

## Decisions

- **三分支隔离**：课程设计全部资料已在 `course-design` 分支完整保存，《软件工程》全部资料已在 `software-engineering` 分支完整保存；`main` 直接移除两者的文档目录与过程历史目录。
- **展示资产保留**：保留 90 秒产品演示《连笔》、25 秒连续实录以及 4 张真实运行效果图（迁移至 `docs/assets/showcase/`），服务于开源项目主页展示，同时诚实注明后期剪辑边界与配乐开源署名。
- **脚本零改动**：`scripts/check-docs.ts` 在 `docs/history/` 不存在时自动跳过历史索引分支，无需改动脚本代码即可保持 `npm run test:docs` 正常校验所有现行文档。

## Risks / Trade-offs

- 移除课程文档后，任何残余相对链接都会导致 `npm run test:docs` 失败；通过全仓扫描和 `npm run test:docs` 门禁确保零断链。
- 本 PR 合入 `main` 后需立即执行 `/opsx:archive` 归档 `opensource-main-docs`，使主规格 `openspec/specs/project-scaffold/spec.md` 完成最终收敛。
