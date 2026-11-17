# M0 · 项目奠基:任务清单

## 1. 仓库脚手架与 CI(负责人:C)

- [x] 1.1 (C) 初始化 Vite + React + TypeScript 工程,引入 Zustand、vitest 依赖
- [x] 1.2 (C) 统一 tsconfig(含 server 独立 `tsconfig.server.json`,D5 单包形态)、ESLint、Prettier 配置,lint 以零错误为通过标准
- [x] 1.3 (C) 建立模块目录:`src/shared/`、`src/canvas/`、`src/agent/`、`src/tools/`、`src/server/`、`src/app/`
- [x] 1.4 (C) 配置 GitHub Actions:PR 上执行 lint 与 vitest,未通过不得合并

分支保护条目已从本清单移除:组织 `touchfish-lab` 为 GitHub Free 计划,该计划对私有仓库不提供分支保护功能,条目在当前条件下无法完成。现状核实与三条候选路线见 [issue #15](https://github.com/touchfish-lab/agentic-canvas/issues/15)。

## 2. 公共类型与归因事务格式(负责人:A,C、B 评审)

- [x] 2.1 (A) 在 `src/shared/` 定义画布数据模型类型:三类元素(文本、图形、连线)字段、`CanvasDocument`、`schemaVersion`
- [x] 2.2 (A) 定义归因事务格式类型:操作数组 + `origin`(`'user' | 'agent'`)+ `actorId` + `episode` + 时间戳
- [x] 2.3 (A) 定义 store API 类型:事务写入(batch)、快照读取、事件订阅、`highlight`/`focus` 瞬态状态
- [x] 2.4 (A) 定义 connector 的元素 ID 引用表示与级联删除规则,端点重算策略以注释形式记录待收敛会确认

## 3. 工具协议接口(负责人:C)

- [x] 3.1 (C) 定义 provider 无关的工具描述 schema:工具名、描述、入参 JSON Schema、执行结果与错误结构
- [x] 3.2 (C) 定义 Tool Registry 接口:注册、`execute`、dry-run(产出计划改动而不应用)
- [x] 3.3 (C) 定义执行层真实 ID 分配与模型临时引用(`tempId`)的映射规则

## 4. Agent Runtime 接口(负责人:B)

- [x] 4.1 (B) 定义统一 Runtime 接口:发起对话、接收事件流(文本增量、工具调用、工具结果、错误)
- [x] 4.2 (B) 定义实现注册与组装层注入约定(Mock、OpenAI 兼容、Anthropic 三实现可切换)
- [x] 4.3 (B) 定义 Mock Agent 的脚本化驱动约定(指定回复与工具调用序列)

## 5. headless store 骨架(负责人:A)

- [x] 5.1 (A) 实现事务写入路径:batch 处理、归因字段校验、缺失即拒绝
- [x] 5.2 (A) 实现事务原子性:任一操作失败整体回滚
- [x] 5.3 (A) 实现结构不变量检查:悬挂引用、connector 两端缺失拒绝
- [x] 5.4 (A) 实现快照读取与事件订阅
- [x] 5.5 (A) 以 vitest 覆盖最小链路:事务原子性、不变量拒绝、订阅事件

## 6. 收敛会与接口定稿(负责人:三人共同)

- [x] 6.1 三人收敛会(2 小时):逐项过 design.md 的 11 项接口决策(D8~D18)与三份接口文件;定案模型供应商、调试/演示两档模型与 key 管理人(成员 B);确认 localStorage 或 IndexedDB;确认仓库单包形态(D5)与模型调用位置(D7)
  - **A 列已补签**(2026-11-06):成员 A 按「代码形状是否与决策一致」逐项确认 D8~D18,核对依据见 `docs/M0-CONVERGENCE.md` 的「A 列确认记录」;D17/D18 仅确认接口口径,实现排 M3。
  - **B 列已补签**(2026-11-12,issue #63):成员 B(`mengh04`)从 Runtime / context / session / panel 的消费侧逐项核对 D8~D18,核对依据(含 `file:line`)见 `docs/M0-CONVERGENCE.md` 的「B 列确认记录」;D17/D18 与 A 列同口径标「👍 接口」,不代签实现完成。
  - **议题 1 已定案**(2026-11-15):B 按代码现状定案并回写 `design.md` / `docs/TEAM_PLAN.md` / `docs/M0-CONVERGENCE.md`(issue #67:采用 `VITE_AGENT_PROVIDER` + 服务端 `OPENAI_API_KEY` / `ANTHROPIC_API_KEY`,不引入 `MODEL_DEBUG_*` / `MODEL_DEMO_*` 前缀)。
  - **议题 2 已定案**(2026-11-15):A(@SummerOneTwo)确认 localStorage 主方案并回写(见 `docs/M0-CONVERGENCE.md` 议题 2 的「A 侧确认」)。
  - **议题 3 已定案**(2026-11-16):C(@szzhangkkk)在 issue #67 确认 `AnchorPosition` 保留 `'auto'` 并按边界求交语义执行,回写见 `docs/M0-CONVERGENCE.md` 议题 3 的「C 侧确认」。
  - **A / B / C 三侧确认齐备**,按 issue #67 的结论由三人共同勾选本项;`docs/M0-CONVERGENCE.md` 与 `design.md` 的回写已全部合入 main。
- [x] 6.2 接口文件与 headless store 骨架经 PR 合入 main,CI 首次完整把关
  - 已由 PR #2(脚手架/CI/工具协议)、PR #4(数据模型/事务流/headless store)、PR #10(Runtime 接口)合入 main,CI 门禁自 PR #2 起生效。
- [x] 6.3 确认 M1(最小垂直切片)的变更范围,提出下一个 change 的 proposal
  - M1 范围见 `openspec/changes/m1-vertical-slice/`;M2 proposal 见 `openspec/changes/m2-agent-harness/`(已通过 `openspec validate`)。
