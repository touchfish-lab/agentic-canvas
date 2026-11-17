# M1 · 最小垂直切片:任务清单

> 前置:m0-foundation 任务 6.2 达成(PR #4 修复 HLC 缺陷并合并);议题 2/3 定案为 A 线输入。

## 1. Tool Registry 实现(负责人:C)

- [x] 1.1 (C) 实现 `createToolRegistry`:register(重名拒绝)、unregister、has、list、execute、dryRun;校验全部发生在 execute/dryRun 内部,无旁路入口
- [x] 1.2 (C) 引入 ajv 做 inputSchema 结构校验(收敛会确认;否决则执行备选:手写子集校验器),校验失败映射 `invalid_params` + JSON Pointer
- [x] 1.3 (C) 实现语义校验器:tempId 前缀与批内可解析性、连线引用存在性、文本非空、坐标有限、重复 ID 拒绝
- [x] 1.4 (C) vitest 覆盖:重名注册拒绝、unknown_tool、四类非法入参(空文本/非法坐标/重复 ID/悬挂引用)、dry-run 不落库、成功路径 affectedIds 与事务归因
- [x] 1.5 (C) 提供内存版 store 适配(实现 ToolStorePort),供 C 线自测与联调前开发

## 2. 内置工具 create_elements(负责人:C)

- [x] 2.1 (C) 实现 `create_elements`:入参 schema(批量 elements,每项含 kind/tempId 必填;text/shape 另必填 text/position/size,connector 另必填 fromTempId/toTempId、不收坐标——端点由几何派生,审查 2.4)、按 M1-C 流程执行、单条归因事务写入
- [x] 2.2 (C) tempId 全链路:执行时分配真实 ID、批内绑定与解析(连线引用同批 tempId 可解析)、`affectedIds` 返回真实 ID
- [x] 2.3 (C) dry-run 产出 PlannedChanges(creates 清单含预分配 ID),与 execute 共享校验路径
- [x] 2.4 (C) vitest:批量创建文本+图形+连线(tempId 引用)端到端断言 store 状态;失败用例画布状态不变

## 3. Agent Runtime 接口与 Mock 实现(负责人:B)

- [x] 3.1 (B) Runtime 接口类型落 `src/shared/`(converse/resume 事件流、episode 生成、MockScript 脚本化约定),按 m0-foundation agent-runtime 规格;shared 小 PR 单独评审合并
- [x] 3.2 (B) Mock Agent 实现:脚本装载、text-delta 回放、tool-call 后等待 resume 再继续、错误注入;不依赖网络
- [x] 3.3 (B) vitest:同一套脚本场景在接口契约下回放正确(episode 共享、多工具调用序列)
- [x] 3.4 (B) 组装层注入点:app 层默认装配 Mock,面板对实现无感知

## 4. 对话面板骨架(负责人:B)

- [x] 4.1 (B) 输入框 + 消息流(用户指令、Agent 流式文本);一条消息生成新 episode
- [x] 4.2 (B) 执行记录展示:工具名、入参摘要、成功(影响摘要)/失败(错误信息),按 episode 分组
- [x] 4.3 (B) 点击执行记录的元素引用 → store highlight/focus 联动
- [x] 4.4 (B) vitest(组件级):消息流渲染、执行记录出现、引用点击触发瞬态

## 5. store 补完与持久化基础(负责人:A)

- [x] 5.1 (A) PR #4 修复收口:`nextHlcRemote` 单调性缺陷修复 + design D14 文本对齐(收敛会确认后回写 m0 工件)(已随 PR #4 修复并合入 main,D14 算法文本与实现一致,单测覆盖单调性;补勾见审查清单 1.4)
- [x] 5.2 (A) 持久化:StorageAdapter 抽象 + localStorage 默认实现(画布文档单键,schemaVersion 校验);执行记录命名空间预留
- [x] 5.3 (A) 刷新恢复链路:启动加载 → 版本校验 → 恢复/空画布兜底 + 提示;vitest 覆盖往返与损坏数据
- [x] 5.4 (A) store 订阅驱动渲染层的数据接口确认(快照不可变保证、事件形状),与渲染对接

## 6. 最小渲染与创建交互(负责人:A)

- [x] 6.1 (A) SVG 渲染三类元素(文本/图形按 shapeKind/连线),Zustand 订阅驱动更新
- [x] 6.2 (A) connector auto 锚点:bbox 求交几何函数(shared geometry)+ 端点重算;vitest 覆盖求交与移动跟随
- [x] 6.3 (A) 用户创建入口(工具栏或双击),构造 origin 'user' 事务写入;高亮/聚焦瞬态的视觉呈现
- [x] 6.4 (A) 渲染冒烟测试(组件级最小:元素出现与更新)

## 7. 端到端联调与验收(负责人:三人,C 主笔用例)

- [x] 7.1 (C) 端到端集成测试:Mock 脚本 → Runtime tool-call → registry.execute → 真实 store 写入 → 订阅事件断言 → 面板执行记录断言;进 CI
  - 证据:`src/app/__tests__/m1-e2e.test.tsx`(2026-11-03,集成复核)
  - 2026-11-18 C 线复核(`szzhangkkk` × C,提交 `d5daadd`):`vitest run` 通过 `src/app/__tests__/m1-e2e.test.tsx` 与 `src/tools/__tests__/` 全量工具测试,确认 Mock → Runtime → `ToolRegistry.execute` → `CanvasStore` → 订阅事件 → `AgentPanel` 执行记录全链路成立(Issue #88)
- [x] 7.2 (A) 手工链路核验:dev 模式下「用户双击建元素 + Agent 批量建元素」画布均正确呈现,刷新后恢复
  - 2026-11-03 B 集成复核:用户双击创建 1 个、Mock 创建 6 个,刷新均恢复;证据 `docs/M1-ACCEPTANCE.md`
  - 2026-11-06 A 在合并后的 main(`cf0b705`)复核通过:工具栏创建文本/矩形/椭圆 3 个 → 刷新恢复 3 个且无 warning;首页提交「画一个三层架构图」→ Mock 经 `create_elements` 创建 6 个(4 形状 + 2 连线),执行记录显示「已创建 6 个元素」→ 刷新恢复 6 个,连线两端引用均有效、无悬挂;双击空白处行内编辑器输入文本 → 元素落地坐标 307/307(含缩放换算)→ 刷新恢复。另复核 #34 的两个修复在 main 生效:文档键损坏时显示恢复提示、会话键缺 style 时不再白屏
- [x] 7.3 三线对照 M1 完成标志逐条验收:画布可创建、数据可序列化(刷新恢复);Mock 对话可用;首工具端到端通过
  - 证据:`docs/M1-ACCEPTANCE.md` 第 4.1 节(A 线复核, PR #40)、第 4.2 节(C 线复核, PR #89)、第 4.3 节(B 线复核, PR #91)均已合入 `main` 并核验通过
- [x] 7.4 提出下一个 change 的 proposal(M2:真实模型接入 + P0 全链路)
  - 已建 `openspec/changes/m2-agent-harness/`,并通过 `openspec validate m2-agent-harness`
