# M0 · 项目奠基:脚手架、CI 与接口冻结

## Why

三人小组按三条子系统线并行开发(成员 A 画布引擎与协同通道、成员 B Agent Runtime 与检索、成员 C 工具协议与安全机制),B、C 都依赖 A 的 store 接口,B 依赖 C 的工具协议。接口不先冻结,并行开发就会在联调阶段集中返工;仓库脚手架与 CI 不先就位,代码规范与测试门禁就无法执行。本 change 是全项目第一个变更,为 M1~M4 的所有后续变更提供前提。

## What Changes

- 初始化仓库脚手架:React + Vite + TypeScript + Zustand,仓库采用单包形态(前端与 server 共用 `package.json`,server 使用独立 tsconfig),统一 tsconfig、ESLint、Prettier 配置与目录结构(`src/shared`、`src/canvas`、`src/agent`、`src/tools`、`src/server`、`src/app`)。
- 建立 CI 流水线:GitHub Actions 执行 lint 与 vitest,作为所有 PR 的合并门禁。
- 定案模型调用位置:真实供应商 Runtime 实现运行在 server 进程,Mock 实现允许进程内运行,模型代理端点归成员 B 负责,key 只存在于 server 端环境变量(D7)。
- 定案并落成三份接口约定文件:画布数据模型与 store API(成员 A 主笔)、工具协议 schema(成员 C 主笔)、Agent Runtime 接口(成员 B 主笔)。
- 定案 11 项跨线接口决策(画布数据模型与连线表示、接口事务语义、ID 分配与临时引用、provider 无关 schema、执行记录持久化归属、affectedIds 反查、归因事务流格式、冲突策略、撤销语义、服务器职责边界、降级开关):D8~D16 写入 specs 与 design,D17/D18(服务器职责边界、降级开关)写入 design,其 spec requirement 在 M2 协同变更提出时补充。
- 搭建 OpenSpec 流程:后续 M1~M4 的开发变更一律通过 `propose → apply → archive` 循环推进。

## Capabilities

### New Capabilities

- `project-scaffold`:仓库脚手架、代码规范与 CI 门禁。覆盖目录结构约定、lint/test 规则、PR 必须通过 CI 才能合并的流程要求。
- `canvas-data-model`:画布数据模型与序列化。覆盖三类元素(文本、图形、连线)的字段结构、connector 的元素 ID 引用表示、`CanvasDocument` 与 `schemaVersion` 的序列化格式。
- `canvas-store`:画布 store 与归因事务流。覆盖事务写入 API(batch 形态、`origin`/`actorId`/`episode` 必填)、唯一写入路径约束、结构不变量检查、撤销语义(逆向 patch、按 episode 分组、撤销即广播事务)、元素级 last-write-wins 冲突策略、快照读取与事件订阅、highlight/focus 瞬态状态、分键持久化与命名空间存储服务。
  - 归档说明:该 capability 的 8 条 requirement 正文已随 PR #32(`a8a3f1a`)与 PR #35(`14819db`)并入 `openspec/specs/canvas-store/spec.md`(主规格库那一版是逐条核对后的超集,例如「事务是唯一写入路径」多一条「用户写入被归因」Scenario)。因此本 change 不保留 `specs/canvas-store/spec.md` 增量,否则归档时 ADDED 会撞同名 requirement 而被拒绝。见 issue #65。
- `tool-calling-protocol`:工具调用协议与执行。覆盖 provider 无关的工具描述 schema(名称、入参 JSON Schema、结果与错误结构)、Tool Registry 注册与 dry-run、执行层真实 ID 分配与临时引用映射、入参校验规则(非法坐标、空文本、重复 ID、悬挂引用)、diff 与操作日志从归因事务流产出。
- `agent-runtime`:Agent Runtime 接口。覆盖统一 Runtime 接口(发起对话、接收事件流)、Mock Agent 与真实供应商实现的可替换性、provider 原生 function calling 的使用约束、纯文本回复流式与工具调用回合非流式的行为约定。

### Modified Capabilities

(无——本 change 是项目首个变更,不存在已有能力的规格修改。)

## Impact

- 新增仓库级初始代码结构与配置文件,影响整个 `src/` 布局与构建配置。
- 三份接口约定文件与 11 项决策是 M1~M4 全部实现工作的输入;接口进入 main 后,`shared/` 目录的改动需要三人同意(小 PR + 群里说明)。
- 引入依赖:React、Vite、TypeScript、Zustand、vitest、ESLint、Prettier;Node 服务器(协同中继 + 模型调用代理)在本 change 只预留 `src/server` 目录与 server 独立 tsconfig,实现属于后续变更。
- 无破坏性变更(绿地项目);Mock Agent 在本 change 只定义接口,实现属于 M1。
