# B 线交付说明：离线智能动态规划 Runtime、压缩元素 ID 保真与三供应商可替换性

> 关联 Issue：[#98](https://github.com/touchfish-lab/agentic-canvas/issues/98) · 关联 OpenSpec：`openspec/changes/b-mock-planner-and-provider-parity` · 子系统：B 线（`mengh04 × B线`，Agent Runtime 与上下文检索）

## 1. 架构概览

在不修改 `src/shared/` 任何冻结接口的前提下，B 线在 `AgentRuntimeProvider` 统一接口背后同时支持三套可无感切换的 Runtime 实现：

```mermaid
flowchart LR
  Panel["AgentPanel + AgentHarness"] -->|"统一 AgentRuntime / SteppableRuntime"| Assembly["createAppAssembly (src/app/assembly.ts)"]
  Assembly -->|"默认离线模式"| Mock["createMockRuntimeProvider + createSmartMockPlanner"]
  Assembly -->|"OpenAI 兼容协议"| OpenAI["createOpenAICompatibleProvider (/chat/completions SSE)"]
  Assembly -->|"Anthropic 协议"| Anthropic["createAnthropicProvider (/messages SSE + thinking signature)"]
  Mock -->|"ToolCall / ToolExecutionResult"| Registry["createBuiltinToolRegistry -> CanvasStore"]
  OpenAI -->|"ToolCall / ToolExecutionResult"| Registry
  Anthropic -->|"ToolCall / ToolExecutionResult"| Registry
```

## 2. MockRuntime 动态规划扩展与静态脚本兼容

`src/agent/runtime/mock.ts` 在保留既有 `ScriptedRuntime.load(script)` 全部分片与并发会话语义的基础上，新增按轮运行的 `MockTurnPlanner` 生成器机制：

1. **静态脚本模式**：一旦调用方显式执行 `runtime.load(script)`，状态位 `hasExplicitScript` 置为 `true`，`converse` 严格按照装载脚本回放 `say` / `call` / `fail` 步骤，完全兼容 `mock.test.ts` 与外部注入脚本的单测。
2. **动态规划模式**：当通过 `createMockRuntimeProvider({ planTurn })` 传入动态规划器且未显式调用 `load(script)` 时，`converse(input)` 驱动 `planTurn({ input, episode, callTool })`：
   - 规划器调用 `await ctx.callTool(call)` 时，Runtime 在 `session.awaitingCallIds` 预先登记 `call.callId`，向 `AgentHarness` 产出 `{ kind: 'tool-call', call, episode }`，待外部调用 `resume(callId, result)` 后通过 `waitForResume` 将真实 `ToolExecutionResult` 返回给规划器；
   - 规划器据此可连续多步调用多个工具（如先 `inspect_canvas` 检测再 `connect_elements` / `arrange_elements` / `update_elements` 修复并二次复检），并在文本阶段继续按 8 个 Unicode code point 分片输出 `text-delta` 与 `text-done`。

## 3. 离线智能动态规划器（`createSmartMockPlanner`）

`createAppAssembly`（`src/app/assembly.ts`）在未外部指定真实模型供应商时自动注入 `createSmartMockPlanner({ getSnapshot: () => store.getSnapshot() })`，将离线用户输入路由至 8 条真实工具与快照分析链路：

| 意图类别     | 典型用户指令                               | 调用链路与实时保护策略                                                                                 |
| ------------ | ------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| 版本归因汇报 | `总结谁改了什么`、`生成版本汇报`           | 调用 `summarize_canvas_history`（按关键词区分 `who-changed-what` / `report-copy` / `version-summary`） |
| 结构体检修复 | `体检画布`、`建议调用 arrange_elements ... 保持层级流向一致` 等五类规则提示 | 按固定建议句式精准对接 `rule-engine.ts` 五类 `finding.suggestion`（不劫持显式选区连线/排布指令），调用 `inspect_canvas` 并按检测报告原位接续 `connect_elements` / `arrange_elements` / `update_elements`（`connect_elements` 只连孤立自由图形端点、不桥接既有集群；重复文案防撞名顺延编号） |
| 画布选区问答 | `当前画布有什么`、`解释选中元素`           | 只读读取 `snapshot.selection` 与 `snapshot.document`，列出带反引号的元素 ID 与语义描述                 |
| 节点串联     | `连接选中节点`、`补充连线`                 | 优先读取选中节点或顶层自由图形，按横纵坐标顺序过滤已存在连线后调用 `connect_elements`                  |
| 版面排布     | `横向整理`、`网格排列`、`纵向对齐`         | 依据目标个数与总宽度选择 `row` / `column` / `grid`，调用 `arrange_elements` 原子更新位置               |
| 元素查找     | `搜索 Agent 推理`、`定位审批网关`          | 提取查询词调用 `search_elements`，返回命中元素 ID 列表供面板 chip 一键定位                             |
| 结构化场景   | `时间线`、`对比表`、`思维导图`、`主题海报` | 优先调用 `create_scene`；若现有元素占满中心区域导致校验拒绝，自动在 `maxBottom + 96` 追加安全模块      |
| 流程图生成   | `生成示例流程图`、`绘制审批流图`           | 空白画布保持首轮标准 6 元素流程；非空画布按既有元素最底缘 `maxBottom + 96` 计算纵坐标避免覆盖旧内容    |

## 4. 长会话历史压缩元素 ID 置顶保真

`src/agent/context/compaction.ts` 中的 `summarizeMessages` 在组装被压缩历史正文之前，通过 `extractElementIds` 扫描待压缩消息正文与 `assistant.toolCalls` 参数序列化字符串，去重提取出现过的 `el-*` 画布元素标识符（上限 24 个）：

- 当历史中包含画布元素 ID 时，在确定性摘要首行生成 `历史涉及元素: el-..., ...`；
- 即使后续对话与工具结果较长触发 `truncateSummary` 尾部字符截断，前序核心元素 ID 仍然保留在摘要顶部，保障跨多轮指代修复的准确性。

## 5. 三供应商可替换性自动化验证

`src/agent/runtime/__tests__/provider-parity.test.ts` 通过本地 Node `http.createServer` 启动同时提供 OpenAI `/v1/chat/completions` 与 Anthropic `/v1/messages` 的真实 HTTP SSE 服务（支持工具参数 JSON 分块流式返回、Anthropic `thinking_delta` + `signature_delta` 及多轮工具结果回传携带签名 `thinking` 块校验），使用同一 `createAppAssembly` 与 React 组件 `<AgentPanel />` 在三套供应商间无差别执行「第 1 轮生成 6 元素流程 → 第 2 轮调用 `summarize_canvas_history` 汇总变更」双轮对话，实测三者最终写入真实 `CanvasStore` 的元素数（6 个）、连线数（2 条）、事务归因（`['agent']`）与工具执行日志呈现全部一致。
