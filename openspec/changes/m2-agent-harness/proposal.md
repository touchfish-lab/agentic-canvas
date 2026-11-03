# Proposal

## Why

M1 已经用 Mock 打穿「指令 → tool-call → registry → 真实 CanvasStore → 画布 → 执行记录」的最小链路，但 agent loop 仍然写在 `AgentPanel` 组件里：UI 负责消费 Runtime、执行工具、resume、维护消息与执行记录。这个形态在 Mock 下单轮可用，接真实模型后会出现三个直接问题：

1. **loop 与 UI 耦合**：取消、重试、多轮工具调用、错误恢复都无法脱离 React 组件测试；
2. **没有 loop memory**：当前只把消息快照写 localStorage，缺少 tool result、画布上下文、token 压缩与跨轮检索；
3. **没有真实 provider 边界**：Runtime 接口已有，但没有 OpenAI 兼容 / Anthropic 实现，也没有把 provider 原生 tool calling 翻译成统一事件。

本 change 将 agent loop 抽成可独立测试的 `AgentHarness`，引入 per-canvas 的 loop memory，并把真实模型接入收敛到 Runtime 适配层。UI 只订阅 harness 事件，不再自己执行工具循环。

## What Changes

- **AgentHarness**：从 `AgentPanel` 抽出 turn/工具循环状态机，负责 `converse → tool-call → executeTool → resume → turn-done`、取消、重试、错误终止与 episode 生命周期；UI 只提交输入和渲染事件。
- **AgentSession**：per-canvas 的 append-only 事件日志，记录 user / assistant / tool-call / tool-result / error / episode / turn；UI 与上下文都从事件派生。切换画布恢复对应 session，新建画布隔离。
- **ContextBuilder**：构建 `CanvasSummary`、`SelectedElements`、`NearbyElements`、`HistorySummary`，控制注入 token，不让整张画布 JSON 直接进 prompt。
- **真实 Runtime**：OpenAI 兼容与 Anthropic 适配器，使用 provider 原生 tool calling；Mock 继续作为测试/离线实现。
- **Panel 重构**：`AgentPanel` 只作为视图层，展示 harness 事件、执行记录、停止/重试；工具执行仍经组装层注入的 `executeTool`。
- **DSH 适配 spike**：验证 DeepSeek Harness 是否能作为 `AgentRuntime` 实现接入；不把 DSH 作为硬依赖。
- **非目标**：`update_elements` / `delete_elements` / undo / diff 由后续 M2 工具 change 承载；协同、检索、P1 不在本 change。

## Capabilities

### New Capabilities

- `agent-harness`：可独立于 UI 运行的 agent turn 状态机，负责工具循环、取消、错误与 episode。
- `loop-memory`：按画布隔离的 AgentSession 事件日志、派生的会话/工具记忆、持久化、token 预算与压缩。
- `agent-context`：画布摘要、选中/附近元素、历史摘要的构建与裁剪。

### Modified Capabilities

- `agent-runtime`：ADDED 真实 provider 适配要求（原生 tool calling、流式文本、取消、错误映射）；Mock 仍满足同一契约。
- `agent-panel`：MODIFIED 面板不再持有 agent loop；只消费 harness 事件并发起/停止 turn。

## Impact

- 代码：`src/agent/harness/`、`src/agent/memory/`、`src/agent/context/`、`src/agent/runtime/openai-compatible.ts`、`src/agent/runtime/anthropic.ts`、`src/agent/panel/`、`src/app/assembly.ts`。
- 接口：`AgentRuntime` 事件形状保持；新增 harness 事件/状态类型；`src/shared/` 的 Runtime 改动仍需三人同意。
- 配置：服务端环境变量持有 API key；浏览器不接触 key；Mock 仍为默认离线模式。
- 测试：harness 状态机、memory 压缩、context 裁剪、provider fixture、Mock E2E；真实 provider 走手工/受控集成验证，不把 key 放进 CI。
- 依赖：M1 收口（PR #30 合并）后才进入实现；C 的 `m2-p0-tools` 与 B 的本 change 共享 harness 接口。
