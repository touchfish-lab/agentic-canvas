# AGENTS.md · AI 协作工作指引

> 适用于在本仓库工作的所有 AI Agent 与团队成员。
> 项目简介见 [README.md](README.md);课题原文见 [docs/PROJECT_BRIEF.md](docs/PROJECT_BRIEF.md);三人分工、里程碑与协作计划见 [docs/TEAM_PLAN.md](docs/TEAM_PLAN.md)。
> 仓库:https://github.com/touchfish-lab/agentic-canvas (Issues 与 Projects 看板均在仓库内)。

## 一、协作四则(每次开工都要走一遍)

### 1. 开工前:先看 Issues 里有没有自己负责的部分

动手写第一行代码之前,先到 GitHub Issues(看板:GitHub Projects)确认有没有指派给自己、或属于自己负责子系统线的部分:

- 有对应 issue:从该 issue 开始,把负责人指派为自己、状态移到 In progress,严格按 issue 内的验收标准交付。
- 没有对应 issue:先按第 3 条的详细程度补一个 issue,再开工;不要在没有 issue 的情况下直接改代码。
- 边界:只做 issue 范围内的事。需要扩大范围时先改 issue 并同步相关成员,不要顺手重构别人的模块。
- 认领规则:谁领谁关,一处改动只由一人负责,避免与其他成员(AI 或人)重复修改同一处文件。

### 2. 遇到阻塞项:立即提 issue,不要自行绕行

下列情况都算阻塞——需要其他人负责的部分才能继续:

- 依赖的接口或文件尚未就绪(例如 store API、工具协议 schema、Runtime 接口未冻结或未合入 main);
- 接口约定与实际实现不一致,无法判断应按哪一侧实现;
- 需要改动 `src/shared/` 的公共类型,或需要他人先完成的前置改动;
- 依赖项缺失导致本地无法验证本次改动。

处理方式:

- 提一个阻塞 issue,标题以 `[阻塞]` 开头,正文写清阻塞点、影响的任务、期望的解除条件与最晚解除时间,并指派给对应负责人(按 TEAM_PLAN 第二节的分工定位)。
- 不要把本地临时替代实现当成正式方案悄悄合入:依赖未就绪时按 TEAM_PLAN 第五节「依赖未就绪时」对接口编程(用 Mock、fixture、内存版实现继续推进),把差异与假设记在该 issue 里。
- 阻塞解除后关闭 issue,并把结论回写到相关 issue 或 change 文档,让后来的人不必重新踩一遍。

### 3. Issue 要写到「接手即可开工、照做即可验收」的详细程度

issue 必须具体到验收细节,不接受「优化一下 XX」「完善相关逻辑」这类无法判定的描述。每条 issue 至少包含:

| 部分        | 要求                                                                                 |
| ----------- | ------------------------------------------------------------------------------------ |
| 背景与目标  | 为什么做、做完是什么效果                                                             |
| 范围        | 要新增或修改的文件、模块、接口;明确不做什么(non-goals)                               |
| 验收标准    | 逐条可验证:输入、预期输出、判定方法;能写成勾选项就写成勾选项                         |
| 验证方式    | 具体命令(如 `npm test`、`npm run lint`、`npm run typecheck`)或需覆盖的用例与操作步骤 |
| 依赖与阻塞  | 前置 issue 编号;若被阻塞,按第 2 条另开阻塞 issue 并互相引用                          |
| 关联 change | 对应的 openspec change 名称与任务编号(如 `m0-foundation` 任务 5.1)                   |
| 完成定义    | 验收标准全部通过 + openspec 工件齐备 + PR 通过 CI 与 review                          |

新建 issue 时使用 `.github/ISSUE_TEMPLATE/` 下的模板(任务 / 阻塞项),模板已按上表列好各项,填满即可。

### 4. 交付 = openspec change + PR + review

任何改动要进入 main,都要走完这条链路,缺一不可:

1. **openspec 先行**:先建 change(`/opsx:propose`),写清 proposal / specs / design / tasks,并运行 `openspec validate <change-name>` 通过;实现过程按 tasks 逐项勾选,合并入 main 后 `/opsx:archive` 归档。
2. **提交 PR**:从 feature 分支提 PR 到 main(main 已保护,禁止直接推送);PR 描述中关联 issue 编号与 change 名称,说明验证方式与验证结果;openspec 工件与代码在同一个 PR 内提交。
3. **必须 review**:PR 必须由另外两人中至少一人 review 通过后才能合并;`src/shared/` 的改动需三人同意,单独走小 PR 并在群里说明。
4. **必须过 CI**:PR 需通过 CI 门禁(`npm run lint`、`npm run format:check`、`npm run typecheck`、`npm test`、`npm run build`,配置见 `.github/workflows/ci.yml`),未通过不得合并。
5. **随 PR 带测试**:功能性 PR 必带对应测试;代码注释用中文,术语与标识符保留英文。

## 二、开发流程(OpenSpec)

本仓库采用 OpenSpec 规格驱动开发流程(CLI:`@fission-ai/openspec`,安装:`npm install -g @fission-ai/openspec@1.14.0`,本仓库固定该版本;升级后运行 `openspec update` 重新生成 AI 指引)。开发变更一律通过三步循环推进:

```
/opsx:propose -> 创建 change 与四件工件(proposal / specs / design / tasks)
/opsx:apply   -> 按 change 实施任务并逐项勾选
/opsx:archive -> 归档 change,规格增量并入主规格库
```

- change 位于 `openspec/changes/<change-name>/`,主规格库位于 `openspec/specs/`,已归档的 change 位于 `openspec/changes/archive/`。
- change 创建后先运行 `openspec validate <change-name>`,通过后才进入 PR。
- Claude Code 使用 `.claude/` 下的命令与技能;其他 AI 工具直接操作 `openspec` CLI,成员可用 `openspec init --tools <tool>` 为自己使用的工具生成指引。

## 三、本地校验命令

提交 PR 前先在本地跑一遍 CI 会执行的全部检查:

| 命令                                                         | 作用                                                                                                                              |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `npm run lint`                                               | ESLint 检查,零错误为通过标准                                                                                                      |
| `npm run format:check`                                       | Prettier 格式检查(`npm run format` 直接改写,`openspec/`、`docs/`、`.claude/` 已在 `.prettierignore` 中排除)                       |
| `npm run typecheck`                                          | 前端、服务端与 QA（`tsconfig.qa.json`）全量类型检查                                                                               |
| `npm test`                                                   | vitest 单次运行（含 `fast-check` 混沌属性测试,`npm run test:watch` 为监听模式）                                                   |
| `npm run build` / `npm run build:server`                     | 前端类型检查与生产构建 / 独立 Node 服务端编译                                                                                     |
| `npm run eval:mock` / `npm run test:matrix`                  | 35 题离线无头 AI 评测门禁 / 69 项 E2E 功能追踪矩阵覆盖校验（`#193` 下线 `F9.16`，含 `F4.12` 流式生长虚影 / #201，均为 CI 必过项） |
| `npm run test:e2e` / `npm run test:gaps`                     | 真机 Playwright Chromium E2E 全量回归 / 覆盖率与 8 项定向变异探针审计                                                             |
| `npx -y @fission-ai/openspec@1.14.0 validate --all --strict` | OpenSpec 全量规格与变更严格校验                                                                                                   |

CI 还会执行 `eval:mock`、`build:server`、`test:matrix` 与 Playwright E2E(完整顺序见 `.github/workflows/ci.yml`)。若平台 `pull_request` 事件异常导致 PR 没有 CI 记录,可用 `gh workflow run CI --ref <分支>` 手动补跑,run 的 `head_branch` 即目标分支。

Node 版本要求见 `package.json` 的 `engines`。

## 四、当前状态

M0 ~ M4 核心里程碑及后续全部体验、安全与质量工程增强均已完成并合入 `main`，对应 OpenSpec 规格均已归档至 `openspec/specs/`：

- **M0 ~ M4 基础与协同里程碑**：仓库脚手架、自研画布与归因事务引擎、多供应商 Runtime 与上下文压缩、结构化场景与离线规则体检、轻量多人协同与独立 Node 服务端同源托管；
- **全功能测试与无头 AI 评测体系（`#112` / `#113` / `#126` / `#141`）**：69/69 真机 Playwright E2E 功能追踪矩阵（`#193` 下线 `F9.16`，含 `F4.12` / #201 流式生长虚影）、`fast-check` 混沌测试、35 题 Golden / 105 题抗饱和扰动无头评测与 8 项定向变异探针（详见 [docs/QA-AND-EVAL-FRAMEWORK.md](docs/QA-AND-EVAL-FRAMEWORK.md)）；
- **UX、主题系统、应用内配置与 Harness 加固（`#120` ~ `#139`）**：8 套声明式耐看主题系统（默认 2A/2B）与画布渲染联动、独立炫彩产品展示页（`?view=showcase`）、专注无界模式（`Ctrl/Cmd+Shift+F`）与节点就地 AI 微调气泡、可折叠右侧协作舱、统一 `+` / `@` / `/` 上下文输入闭环、应用内供应商热配置与安全护栏、DSH 风格中间件/步数死循环熔断/运行中实时 Steering/批量删除自动保护。

验收核查与彩排流程见 [docs/M4-ACCEPTANCE-AND-DEMO.md](docs/M4-ACCEPTANCE-AND-DEMO.md)。
