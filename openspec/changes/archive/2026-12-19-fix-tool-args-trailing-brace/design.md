## Context

`OpenAICompatibleAdapter` 与 `AnthropicAdapter` 共用 `parseToolArguments`（`src/agent/runtime/providers/arguments.ts`）将流式累积完成的工具入参字符串解析为对象。既定防线要求：流被截断时宁可报错，绝不能把半截 JSON 当空参数执行。

## Goals / Non-Goals

- **Goals**：在零误伤上述防线的前提下，无损恢复「完整根 JSON 对象 + 尾部多余闭合大括号 `}`」这类已知模型括号计数偶发偏差。
- **Non-Goals**：
  - 不做通用启发式 JSON 修复（不补全缺失引号/括号，不截断未结束数组/对象）。
  - 不接受拼接的多个对象（`{"a":1}{"b":2}`）或尾部带任意非 `}` 垃圾文本的输入。

## Decisions

1. **快路径不变**：先执行 `JSON.parse(trimmed)`，合法 JSON 零额外扫描开销。
2. **字符串转义感知扫描**：`extractBalancedRootWithTrailingBraces` 仅在 `trimmed.startsWith('{') && trimmed.endsWith('}')` 时运行；维护 `inString` / `escaped` / `depth`，精确忽略字符串字面量内的 `{`、`}` 与转义引号 `\"`、`\\`。
3. **严格尾部白名单**：找到根对象首次回到 `depth === 0` 的闭合索引 `closeIndex` 后，要求 `closeIndex < trimmed.length - 1` 且剩余子串严格匹配 `/^[\s}]+$/`；随后对前缀 `trimmed.slice(0, closeIndex + 1)` 再做一次标准 `JSON.parse` 与对象类型校验。

## Risks / Trade-offs

- **不会掩盖真实截断**：截断 JSON 的 `depth` 永远不会回到 `0`（或前缀本身仍无法通过 `JSON.parse`），必然继续抛出 `ProviderRequestError`。
- **不会吞掉并行双对象拼接**：第二个对象以 `{` 开头，不满足 `/^[\s}]+$/`，必然拒绝。
