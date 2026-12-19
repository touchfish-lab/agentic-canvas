# 工具协议与安全边界

## 从请求到结果

[共享协议](../src/shared/tool-protocol.ts)定义 `ToolDefinition`、`ToolCall` 与 `ToolExecutionResult`。[注册表](../src/tools/registry.ts)提供模型可发现的名称、说明和输入 schema，按调用 ID 对应结果。

下面是一次改名的协议示例。调用方需用快照中的真实 ID 替换示意值。示例省略供应商传输层。

```json
{
  "callId": "edit-1",
  "toolName": "update_elements",
  "input": {
    "updates": [{ "elementId": "node-2", "text": "引擎点火" }]
  }
}
```

1. 注册表拒绝未知工具与不符合 schema 的输入。[结构校验器](../src/tools/validate.ts)实现 JSON Schema 的子集，支持类型、必填项、枚举和数组约束等。处理器另行检查空白字段、尺寸与目标是否存在。[更新处理器](../src/tools/builtin/update-elements.ts)再核对目标和允许的字段。跨调用的临时 ID 由[本轮映射](../src/tools/temp-id.ts)解析。
2. 对支持预演的工具，`dryRun` 返回计划，实际提交时再检查当前状态。写工具通过事务适配器更新 Store，单个事务校验失败时不能留下半份结果。
3. 成功结果包含 `ok`、`callId`、`toolName` 和 `affectedIds`，按需带事务与输出。失败结果包含错误码和消息。读取成功不等于发生写入。回执以[实际改动](../src/agent/quality/receipt-facts.ts)为依据。
4. 多次工具执行可以产生多笔事务。后一步失败或用户停止时，已提交步骤仍需检查，必要时按轮撤回。

## 内置工具

[内置处理器](../src/tools/builtin/)共 16 个。单次请求可见的工具还取决于任务、配置和运行环境。

| 用途 | 工具 | 核对重点 |
| --- | --- | --- |
| 编辑 | `create_elements`、`update_elements`、`connect_elements`、`delete_elements` | 创建、原位修改、连接方向、级联影响 |
| 排版 | `arrange_elements`、`create_scene`、`reflow_scene` | 选区范围、结构化布局与已有场景重排 |
| 画布理解 | `search_elements`、`inspect_canvas`、`summarize_canvas_history` | 元素命中、规则诊断、历史归因 |
| 资料 | `web_search`、`research_web`、`research_brief` | 联网可用性、来源和引用 |
| 图像 | `analyze_reference`、`generate_image`、`environment_image` | 附件、图像后端和可用能力 |

[create_scene 对外协议](../src/tools/builtin/create-scene.ts)接受 `mindmap`、`product-mindmap`、`timeline`、`gantt`、`comparison-table` 和 `sequence`。鱼骨图用 `mindmap` 的 `fishbone` 布局，同组还支持 `balanced`、`right` 和 `tree`。不要把本地布局类型全集当作模型可选模板。

## 操作保护

| 情况 | 处理与限制 |
| --- | --- |
| 同名或局部改写 | 明确选区、引用和真实 ID，核对选区外变化。参见[引用约束](../src/tools/mention-scope.ts) |
| 删除已有内容 | [面板](../src/agent/panel/useAgentHarness.ts)根据预演计划包含的级联结果判断。通常删除至少 3 个已有元素时需确认，受保护的已选原件即使更少也可能触发确认。等待 30 秒超时取消 |
| 本轮草稿 | [草稿跟踪](../src/agent/panel/turnDrafts.ts)只豁免同一轮确实创建的草稿，历史元素仍计数。确认后的目标变化需要重新核对 |
| 重试和中断 | [中间件](../src/agent/harness/middleware.ts)默认限制单轮 10 分钟，连续相同工具错误默认 3 次熔断。步数上限仅在显式设置时生效 |
| 本地诊断 | [规则引擎](../src/tools/insights/rule-engine.ts)检查孤立、重复、层级、重叠和未命名图形。诊断提示可能需要人工判断 |
| 外部服务 | 密钥经服务端管理。模型、检索、图像或网页服务可能接收相关内容，撤回画布无法撤销外部请求。请限制访问并使用适合外发的样例 |

## 扩展与验证

新增工具时定义输入 schema 和处理器，注册到内置工具集合。修改画布的工具还需覆盖预演、真实执行、越界输入、失败不写入、归因和撤回。可从[注册表测试](../src/tools/__tests__/registry.test.ts)、[场景测试](../src/tools/__tests__/create-scene.test.ts)和[删除确认测试](../e2e/specs/delete-approval.spec.ts)开始。
