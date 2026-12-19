## Why

真实联调 `deepseek-v4.1-flash` 等模型生成深度嵌套的长工具入参（如 6 分支思维导图 `create_scene`）时，上游在 `status: 200` 且 `finish_reason: "tool_calls"` 正常结束的情况下，偶尔在完整合法的根 JSON 对象末尾多吐出 1 个多余的闭合大括号 `}`（例如 `..."title": "计算机组成原理知识图谱"}}`）。当前 `parseToolArguments` 直接调用严格 `JSON.parse`，将此类可无损恢复的参数直接判为截断失败（#317）。

## What Changes

- 扩展 `src/agent/runtime/providers/arguments.ts` 中的 `parseToolArguments`：当严格 `JSON.parse` 失败且输入以 `{` 开头、以 `}` 结尾时，执行 JSON 字符串与转义感知的花括号深度扫描；仅当首个平衡闭合的根对象之后**只包含空白与多余 `}`** 时，安全截去尾部多余 `}` 并重新解析。
- 严格保留原有安全边界：真正被截断的 JSON、内部语法错误、非对象结果（数组/原始值/`null`）以及拼接多个 JSON 对象（如 `{"a":1}{"b":2}`）均继续抛出 `ProviderRequestError`（HTTP 502）。
- 补充 `arguments.test.ts` 单元测试与 `adapters.test.ts` 流式集成测试。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `agent-runtime`: 工具入参 JSON 解析安全容忍完整根对象末尾多余的闭合大括号 `}`，并保持对截断与多对象拼接的严格拒绝。

## Impact

- 影响文件：`src/agent/runtime/providers/arguments.ts`、`src/agent/runtime/providers/__tests__/arguments.test.ts`、`src/agent/runtime/providers/__tests__/adapters.test.ts`。
- 不修改 `src/shared/`，不改变既有合法请求路径性能与语义。
