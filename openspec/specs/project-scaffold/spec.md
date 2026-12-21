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

根目录 `README.md`、`AGENTS.md`、`.env.example` 和当前技术指南必须（MUST）与实际入口、配置、工具协议及测试脚本一致，区分当前行为、历史快照与单次复验结论。

#### Scenario: 新用户按 README 接入真实大模型与启动服务

- **WHEN** 首次检出仓库的用户按说明安装并启动
- **THEN** 可以在应用内设置供应商并验证真实改写，也可定位环境变量、独立 Node 宿主、离线体验和存储边界

#### Scenario: 开发者核对质量保障与评测基线文档

- **WHEN** 开发者从文档导航查看架构、工具和测试说明
- **THEN** 能找到实际实现、可运行的验收命令、功能矩阵、无头评测及变异探针的来源，清楚区分离线检查与在线验收

### Requirement: 仓库依赖锁文件不得残留可无损修复的已知安全漏洞
`package-lock.json` 中的直接与传递依赖 MUST 保持 `npm audit` 零已知漏洞状态（涵盖 `cross-spawn`、`zod` 与 `@typescript-eslint/*` 链路中的 `minimatch`），并在升级后通过全量 lint、类型检查、测试与构建门禁。

#### Scenario: 执行 npm audit 检查零漏洞
- **WHEN** 在仓库根目录运行 `npm audit`
- **THEN** 命令以退出码 `0` 结束并报告 `found 0 vulnerabilities`

### Requirement: 课题验收入口与交付材料

仓库必须（MUST）提供六项课题验收的操作、预期结果、代码或自动测试依据，以及可播放的真实画布演示。演示应说明模型和剪辑范围，不能将已有画布回放当作实时生成。

#### Scenario: 复核交付

- **WHEN** 评审人从 README 进入验收
- **THEN** 可定位演示视频、操作步骤、课程设计项目说明、独立的《软件工程》材料和原始题面，识别历史过程记录

#### Scenario: 交付说明失效

- **WHEN** 当前文档引用不存在的本地文件或不存在的 npm 脚本
- **THEN** 本地检查与 CI 报出文件和失效引用，并以非零状态退出

#### Scenario: 核对剪辑版操作标记和场景

- **WHEN** 评审人在演示中暂停发送、选中、撤回或切换场景的画面
- **THEN** 操作标记指向对应控件或元素，画布结果有可供观察的稳定画面，字幕和章节指向实际镜头，说明中交代后期指针的用途并能找到连续实录

#### Scenario: 复演课程设计中的主张

- **WHEN** 评审人根据项目说明复演生成、局部改写、撤回、主题和场景展示
- **THEN** 文档覆盖架构、工具协议、上下文策略和安全边界，并分别标明真实模型记录、已有文档的可编辑性与后期制作范围。验收包不混入其他课程的报告、个人配置和对话日志
