## ADDED Requirements

### Requirement: 离线智能动态规划 Mock Runtime
Mock Runtime 必须在（MUST）完整保留 `ScriptedRuntime.load(script)` 既有静态脚本回放行为的基础上，支持通过可选 `planTurn` 生成器在无网络环境下动态读取真实 `CanvasStore` 快照与实时 `ToolExecutionResult` 进行多步工具调用与流式文本回复；默认 `createAppAssembly` 接入 `createSmartMockPlanner` 后，空白画布首轮示例请求生成标准 6 元素流程，非空画布追加创建自动避开既有元素坐标包围盒。

#### Scenario: 显式静态脚本回放与动态规划切换
- **WHEN** 调用方通过 `runtime.load(script)` 装载静态脚本或未装载脚本且注入 `planTurn`
- **THEN** 装载静态脚本的实例严格按静态脚本顺序回放，未装载静态脚本的实例则经由 `planTurn` 产出动态工具调用并在 `resume` 后继续获取真实工具执行结果

#### Scenario: 非空画布防重叠追加与版本汇总
- **WHEN** 在已有元素的画布上经默认 Mock Runtime 先发起创建流程指令，再发起“总结谁改了什么”或画布体检修复指令
- **THEN** 新建流程坐标位于已有元素下缘安全间距之外，后续总结或修复指令调用真实 `summarize_canvas_history`、`inspect_canvas`、`connect_elements`、`arrange_elements` 等内置工具并在回复中返回真实元素 ID

### Requirement: 三供应商真实 HTTP SSE 可替换性验证
在同一 `createAppAssembly` 与 `AgentPanel` 装配链路及真实 `CanvasStore`、`ToolRegistry` 上，`mock`、`openai-compatible` 与 `anthropic` 三种 `AgentRuntimeProvider` 必须（MUST）均可完成同一套“创建带连线节点 → 调用只读工具汇报历史变更”多轮对话流程，无需对面板组件做任何分支修改。

#### Scenario: 三套 Runtime 经同一装配入口达成一致画布终态
- **WHEN** 分别注入 Mock 规划器、`OpenAICompatibleProvider`（连接真实本地 HTTP SSE 服务）与 `AnthropicProvider`（连接真实本地 HTTP SSE 服务并携带思考签名续接）运行同一组两轮指令
- **THEN** 三组运行的 `CanvasStore` 均写入由 `agent` 归因的图形与连线元素，且均完成工具执行记录渲染与版本总结回复
