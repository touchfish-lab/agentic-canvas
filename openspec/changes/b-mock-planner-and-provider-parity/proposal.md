# 变更提案: 离线智能动态规划 Mock Runtime、压缩元素 ID 保真与三供应商可替换性验证

## 为什么

1. 当前 `src/app/assembly.ts` 中默认启用的 `MockRuntime` 通过 `load(DEMO_SCRIPT)` 固定回放一条写好坐标的 6 元素创建脚本，无法读取当前 `CanvasStore` 文档与选区状态，也无法根据用户指令调用 `create_scene`、`connect_elements`、`arrange_elements`、`inspect_canvas`、`search_elements` 与 `summarize_canvas_history`，导致离线或未配置上游密钥时的工作台只能重复原地覆盖同一组示例图形。
2. 长会话对话进入 `planCompaction` 尾部裁剪后，旧消息正文中曾出现过的画布元素 ID 若位于摘要后段会被截断舍弃，降低多轮指代修复与精确更新的可靠性。
3. 主干虽然已接入 `mock`、`openai-compatible` 与 `anthropic` 三套 `AgentRuntimeProvider`，还缺少在真实本地 HTTP SSE 服务、真实 `CanvasStore` 与 `AgentPanel` 同一组装入口下统一跑通“创建连线流程 → 多轮历史汇总”的端到端可替换性自动化测试。

## 目标

- 在保留 `ScriptedRuntime.load(script)` 全部既有静态脚本行为的前提下，为 `MockRuntime` 增加按轮调用的 `MockTurnPlanner` 动态规划接口。
- 新增离线智能动态规划器 `createSmartMockPlanner`，并在 `createAppAssembly` 的默认 Mock 模式下接入，支持版本总结、画布与选中元素问答、结构体检与一键修复、节点连接、版面整理、元素搜索、结构化场景生成与画布追加坐标避让。
- 在 `planCompaction` 的确定性历史摘要顶部置顶保留去重后的 `el-*` 画布元素 ID（最多 24 个），保证截断场景下关键实体标识不丢失。
- 编写基于真实本地 HTTP SSE 服务、真实 `CanvasStore` 与 `AgentPanel` 的三供应商可替换性一致测试及对应交付文档，确保 `src/shared/` 保持零改动。

## 范围与非目标

- 范围：`src/agent/runtime/mock.ts`、`src/agent/runtime/mock-planner.ts`、`src/agent/runtime/index.ts`、`src/app/assembly.ts`、`src/agent/context/compaction.ts`、对应单元测试与可替换性测试、`docs/B-RUNTIME-AND-PARITY.md`。
- 非目标：
  - 不修改 `src/shared/` 下任何公共接口文件。
  - 不触碰独立服务端 `/api/embeddings`、前端工作台 `App.tsx`、协同身份注入以及存量归档 PR 所涉文件。
