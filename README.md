# agentic-canvas

支持 AI Agent 协作的智能画布课题项目。课题说明存档于 [docs/PROJECT_BRIEF.md](docs/PROJECT_BRIEF.md),三人分工与里程碑计划见 [docs/TEAM_PLAN.md](docs/TEAM_PLAN.md)。

## 开发流程

本仓库采用 OpenSpec 规格驱动开发流程(CLI:`@fission-ai/openspec`,安装:`npm install -g @fission-ai/openspec@1.14.0`,本仓库固定该版本;升级后运行 `openspec update` 重新生成 AI 指引)。开发变更一律通过三步循环推进:

```
/opsx:propose -> 创建 change 与四件工件(proposal / specs / design / tasks)
/opsx:apply   -> 按 change 实施任务并逐项勾选
/opsx:archive -> 归档 change,规格增量并入主规格库
```

- change 位于 `openspec/changes/<change-name>/`,主规格库位于 `openspec/specs/`,已归档的 change 位于 `openspec/changes/archive/`。
- change 创建后先运行 `openspec validate <change-name>`,通过后才进入 PR。
- Claude Code 使用 `.claude/` 下的命令与技能;其他 AI 工具直接操作 `openspec` CLI,成员可用 `openspec init --tools <tool>` 为自己使用的工具生成指引。

## 当前状态

M0(脚手架、CI、接口冻结)进行中,任务清单见 `openspec/changes/m0-foundation/tasks.md`。M0 之后开始代码实现,目录约定见 TEAM_PLAN 第六节。
