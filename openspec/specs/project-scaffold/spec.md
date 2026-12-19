# project-scaffold Specification

## Purpose

定义仓库工程基建契约:标准目录结构(前端与 server 分层)、ESLint/Prettier 代码规范、CI 合并门禁(lint、format、typecheck、test、build)与功能性 PR 必带测试的提交要求。这是所有后续 change 进入 main 的统一工程前提。

## Requirements

### Requirement: 标准目录结构
仓库必须(SHALL)采用固定的模块目录结构:`src/shared/` 存放公共类型与常量,`src/canvas/` 承载画布引擎,`src/agent/` 承载 Agent Runtime,`src/tools/` 承载工具协议与安全机制,`src/server/` 承载协同中继服务器,`src/app/` 为组装层。`src/shared/` 的任何改动必须(MUST)经过三人共同同意并以独立小 PR 合入。

#### Scenario: 新增公共类型
- **WHEN** 任一成员需要向 `src/shared/` 添加或修改类型定义
- **THEN** 必须以独立小 PR 提出,并经过另外两人中至少一人 review 后才能合入 main

#### Scenario: 线内改动
- **WHEN** 成员在自己负责的线目录(如 `src/canvas/`)内提交改动
- **THEN** 只需按普通 PR 流程经另一人 review 后合入,无需三人共同同意

### Requirement: 代码规范与格式化
仓库必须(SHALL)配置统一的 TypeScript 编译选项(tsconfig)、ESLint 规则与 Prettier 格式化配置,三者由成员 C 在脚手架 PR 中一次性完成。lint 必须以零错误为通过标准。

#### Scenario: PR 含 lint 错误
- **WHEN** 一个 PR 引入的代码未通过 ESLint 检查
- **THEN** CI 必须判定失败,该 PR 不得合并

### Requirement: CI 合并门禁
仓库必须(SHALL)配置 GitHub Actions 流水线,在每次 PR 上执行 lint 与 vitest 测试。CI 未通过的 PR 不得合并进 main。

#### Scenario: CI 通过后合并
- **WHEN** 一个 PR 的 lint 与测试在 CI 中全部通过并获得至少一人 approve
- **THEN** 该 PR 允许合并进 main

#### Scenario: CI 失败阻断
- **WHEN** 一个 PR 的 CI 检查存在任一失败项
- **THEN** 该 PR 必须保持未合并状态,直到问题修复并重新通过 CI

### Requirement: 测试随 PR 提交
功能改动必须(MUST)在同一个 PR 中携带对应的测试用例;纯文档与配置改动除外。测试框架必须(MUST)为 vitest。

#### Scenario: 新功能缺少测试
- **WHEN** 一个功能 PR 未携带针对新功能的测试用例
- **THEN** 评审人必须要求补充测试后才能 approve

### Requirement: 全功能真机 E2E 追踪矩阵与混沌测试门禁
仓库必须（MUST）维护覆盖画布手工创作、视口与多画布工作台、持久化导出与容错恢复、Agent 对话与执行前预览、审计日志与按轮次撤销、多人实时协同与断网降级、主动健康体检、视觉附件与模型配置切换共八大功能域的功能追踪矩阵，并通过连接真实独立服务端宿主的 Playwright 浏览器测试达成 100% 功能点绑定覆盖；同时必须（MUST）包含针对画布事务/撤销不变量与多人协同 LWW 乱序收敛的属性基随机测试及历史反例回放机制，在 CI 中自动执行校验。

#### Scenario: 功能追踪矩阵缺项阻断
- **WHEN** 功能追踪矩阵中任一已登记功能点未被任何端到端测试用例标记覆盖，或任一真机端到端测试失败
- **THEN** 矩阵校验或 E2E 门禁返回非零退出码并阻断合并

#### Scenario: 混沌并发与混编撤销保持结构不变量及收敛性
- **WHEN** 属性测试随机生成多步用户与 Agent 改写、按轮次撤销操作，或以不同乱序向多客户端投递并发协同事务
- **THEN** 每一中间态与终态均通过 `checkStructureInvariants` 校验，且接收相同事务集的所有协同副本收敛至相同的画布元素状态

### Requirement: 入口 README 与核心技术文档与实现保持同步
仓库根目录 `README.md`、`AGENTS.md`、`.env.example` 以及 `docs/` 下的架构、安全与测试评测说明文档必须（MUST）与 `main` 分支的实际能力、HTTP 接口路由、环境变量、目录结构、npm 脚本及 QA/评测基线指标保持一致，确保新用户与开发者可按文档零障碍完成启动、配置与校验。

#### Scenario: 新用户按 README 接入真实大模型与启动服务
- **WHEN** 用户首次克隆仓库并依照 `README.md` 快速上手章节启动应用并配置真实模型供应商
- **THEN** 文档优先指引通过应用内设置抽屉选择预设、测试连接并热生效（无需手改 `.env` 或重启），同时提供 `.env` 与 `npm start` 独立生产宿主方案，且所有命令、端口与环境变量与代码实测一致

#### Scenario: 开发者核对质量保障与评测基线文档
- **WHEN** 开发者查阅 `docs/QA-AND-EVAL-FRAMEWORK.md`、`docs/AGENT-ARCHITECTURE.md` 与 `docs/TOOLS-AND-SAFETY.md`
- **THEN** 文档中的功能矩阵数量（70 项）、无头评测题数（35 题 Golden / 105 题扰动）、变异探针数量（9 个）、Harness 中间件/Steering/批量删除保护及供应商配置接口安全护栏均与当前仓库实现一致

### Requirement: 仓库依赖锁文件不得残留可无损修复的已知安全漏洞
`package-lock.json` 中的直接与传递依赖 MUST 保持 `npm audit` 零已知漏洞状态（涵盖 `cross-spawn`、`zod` 与 `@typescript-eslint/*` 链路中的 `minimatch`），并在升级后通过全量 lint、类型检查、测试与构建门禁。

#### Scenario: 执行 npm audit 检查零漏洞
- **WHEN** 在仓库根目录运行 `npm audit`
- **THEN** 命令以退出码 `0` 结束并报告 `found 0 vulnerabilities`
