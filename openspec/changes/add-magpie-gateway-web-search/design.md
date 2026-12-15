## Context

Magpie 网关（默认监听 `http://127.0.0.1:3425`）向客户端提供统一模型路由（`/v1/chat/completions`、`/v1/messages`）与内置工具 MCP 服务（`/mcp/magpie/web-search`）。其联网搜索服务复用了用户在 Magpie 中配置的搜索引擎或具备搜索能力的模型，但通过 Streamable HTTP MCP 端点对外提供，而非 `/search` 或 Anthropic `web_search_20250305`。

## Goals / Non-Goals

- **Goals**
  - 在 `src/server/web-search.ts` 中新增 `magpie` 引擎，支持调用 `/mcp/magpie/web-search` 的 `web_search` 工具并归一化为 `WebSearchResult`。
  - 支持将模型地址（如 `http://127.0.0.1:3425/v1`）、网关根地址（`http://127.0.0.1:3425`）或完整 MCP 地址自动归一到 `/mcp/magpie/web-search`。
  - 本地无 gateway-key 场景免密钥开箱即用，远程/共享网关场景支持可选 Bearer 密钥及同源模型密钥安全复用。
  - 在「设置 → 搜索」与「设置 → 模型」提供清晰的配置、复用与测试入口。
- **Non-Goals**
  - 不改动 `src/shared/` 公共类型。
  - 基于 #304 的五级免密钥回退链（`exa-mcp → baidu → sogou → duckduckgo → bing`）叠栈集成，不破坏既有回退顺序。
  - 不对任意非 Magpie 的第三方 `custom-openai` / 内置服务商域名盲目发送 `/mcp/magpie/web-search` 请求或泄露其 API Key（绝不仅凭用户可编辑的档位名称包含 `magpie` 触发自动探测）。

## Decisions

1. **MCP HTTP 调用方式与安全护栏**：
   - `resolveMagpieSearchEndpoint` 校验仅允许 `http:`/`https:` 协议，拒绝内嵌账号密码及云元数据/链路本地地址（允许本机 loopback `127.0.0.1:3425`），大小写不敏感归一子路径代理与完整 `/mcp/magpie/web-search` 端点。
   - 向规范化后的 `/mcp/magpie/web-search` 发送无状态 JSON-RPC 2.0 `POST` 请求（`method: 'tools/call'`，`params: { name: 'web_search', arguments: { query, count: MAX_RESULTS } }`），携带 `Accept: application/json, text/event-stream`。
   - 响应体受 512KB 上限保护；复用统一 SSE/JSON-RPC 解析器（支持多行 `data:` 合并、按 `id` 选择最终响应、优先暴露 `error` 帧并忽略 `notifications/*`），上游错误文本与 `handleWebSearch` 均对 `apiKey` 执行脱敏。
2. **结果文本归一化与 URL 安全过滤**：
   - Magpie `web_search` 返回的 `result.content[].text` 为编号条目格式（`<index>. <title> — <url>\n<excerpt>`）。
   - 解析器按编号标题行切分条目，使用 `isSafeHttpUrl` 过滤内网/云元数据/含凭据 URL，截断标题（最长 300 字符）与摘要（最长 500 字符）并去重；当上游格式略有差异时回退解析 Markdown 链接或裸 URL 行。
3. **网关识别与同源密钥复用**：
   - 通过 `isLikelyMagpieProvider(baseURL)` 严格基于 URL 特征（路径含 `/mcp/magpie` 或本机默认端口 `3425`）且仅限自定义服务商预设（`custom-openai` / `custom-anthropic`）开启模型页复用勾选与 `auto` 模式自动优先命中，避免仅因档位命名含 `magpie` 向第三方域名外发请求。
   - 显式选择 `magpie` 引擎且未单独填写搜索 API Key 时，仅在活跃档位开启 `reuseForSearch`、命中 Magpie 网关且 `safeOriginOf(activeProfile.baseURL) === safeOriginOf(magpieBaseURL)` 时才复用活跃模型档位的 `apiKey`，严守复用开关语义与同源边界。

## Risks / Trade-offs

- **风险**：不同版本 Magpie 的 `web_search` 输出文案可能略有差异。
  - **缓解**：解析器同时支持 `—` / `–` / `-` 编号分隔、Markdown 链接及裸 URL 回退，并对 `isError` / 空结果给出清晰错误以便 `auto` 回退。
- **风险**：与 #304（免密钥搜索链路修复）涉及相同的搜索引擎枚举与设置文件。
  - **缓解**：本 PR 叠栈于 `fix/keyless-web-search-fallback` 之上并采用并集式集成，确保 `magpie` 与 `exa-mcp` / `baidu` / `sogou` 完整共存、零冲突合并。
