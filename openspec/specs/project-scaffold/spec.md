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
