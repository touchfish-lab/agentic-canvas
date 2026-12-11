# Proposal: streaming-ghost-preview

## 背景与问题

常规大模型工具调用需等待模型输出完整 JSON 参数后前端才能触发执行与画布写入，在生成多节点流程图或结构化场景时往往存在 10~30 秒的空白等待。前置共享协议变更 `streaming-tool-args-protocol`（PR #206）已在 `src/shared/agent-runtime.ts` 的 `AgentEvent` 中冻结了 `tool-call-args-delta` 事件契约，但各 Runtime Provider 尚未在流式接收参数分片时发出该事件，Harness 与渲染层也尚未消费该事件绘制乐观虚影。

## 变更目标

实现 #201「流式生长虚影：工具参数边生成边上屏」主链路：

1. **Provider 与 Mock 流式参数增量上报**：
   - `AnthropicAdapter` 在 `content_block_delta` 收到 `input_json_delta` 时实时产出 `tool-call-args-delta`（附 `callId`、`toolName`、`delta`、`partialJson`）；
   - `OpenAICompatibleAdapter` 在 `delta.tool_calls[].function.arguments` 到达时实时产出 `tool-call-args-delta`；
   - `ProviderRuntime` 在 `streamStep` 与 `converse` 中透传该事件；
   - `MockRuntime` 支持对 `create_elements` / `create_scene` 的工具参数分段吐出，便于离线本地验证与自动化测试。
2. **容错增量 JSON 解析与虚影提取**：
   - 仅针对 `create_elements` 与 `create_scene` 两个创建类工具，从不完整的 `partialJson` 中容错提取已闭合的元素/节点草稿（忽略截断字符串、未闭合数组/对象，正确处理转义引号与字符串内花括号）；
   - 对 `update_elements`、`delete_elements` 等其他工具不产生虚影，且完全不改写工具执行与校验逻辑。
3. **画布虚影层渲染与生命周期收敛**：
   - `AgentHarness` 透传 `tool-call-args-delta`，`useAgentHarness` 按 `callId` 维护只读 `streamingGhosts` 状态；
   - `CanvasView` 新增 `<g data-layer="streaming-ghosts" pointerEvents="none">` 层，以 40% 透明度虚线轮廓展示虚影（不写入 `CanvasStore`，不污染 SVG/PNG 导出）；
   - 工具执行成功（真实元素落库）或失败 / 被拒 / 中断 / 回合结束时，对应虚影立即清空，画布保持一致性。

## 非目标（Non-Goals）

- 不再修改 `src/shared/` 公共类型（复用前置小 PR #206 已冻结的 `tool-call-args-delta` 事件）；
- 不对 `update_elements` / `delete_elements` 做流式虚影；
- 不改变任何工具的入参校验、dry-run 或事务写入逻辑。

## 关联 Issue 与 Change

- Issue: #201（总览 #190）
- 前置共享协议 Change: `streaming-tool-args-protocol`（PR #206）
