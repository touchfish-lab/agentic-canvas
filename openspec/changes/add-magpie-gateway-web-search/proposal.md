## Why

#302 · 当用户使用本机或自建 Magpie 网关（默认 `http://127.0.0.1:3425`）接入模型时，即使 Magpie 本身已配置 DeepSeek / Tavily 等联网搜索服务，也无法在 `agentic-canvas` 中通过有密钥搜索或密钥复用调用 Magpie 的搜索能力：
1. Magpie 将统一联网搜索暴露为 Streamable HTTP MCP 端点 `/mcp/magpie/web-search`（JSON-RPC `tools/call` 调用 `web_search`），而 `agentic-canvas` 的服务端搜索代理仅实现了 Tavily / Brave / Exa 的独立 REST 接口，以及 DeepSeek / Anthropic 的 `/messages`（`web_search_20250305`）接口。
2. 模型配置页的「联网搜索复用此密钥」开关与服务端 `resolveImplicitKeyedSearch` 仅允许 `deepseek` 与 `anthropic` 预设，跳过了以自定义服务商接入的 Magpie 网关。

## What Changes

- 服务端搜索代理新增 `magpie` 搜索引擎：通过 MCP Streamable HTTP 协议向 `{gateway}/mcp/magpie/web-search` 发送 `tools/call`（`web_search`），兼容网关根地址、`/v1` 模型地址与完整 MCP 路径，支持 JSON 与 SSE 响应解析及可选 Bearer 网关密钥。
- 服务端配置管理注册 `magpie` 引擎，并支持对已启用 `reuseForSearch` 的 Magpie 自定义服务商在 `auto` 模式下优先走 Magpie 网关搜索；在显式选用 `magpie` 且未单独填写密钥时，允许安全复用同 origin 活跃模型档位的网关密钥。
- 前端设置面板在「搜索」子页新增「Magpie 网关」引擎选项（支持网关地址、可选 API Key、连通测试与保存），并在「模型」子页对 Magpie 自定义服务商显示联网搜索复用勾选项。

## Capabilities

### Modified Capabilities
- web-search: 新增 Magpie 网关（`/mcp/magpie/web-search`）MCP HTTP 联网搜索适配器与结果归一化
- workbench-settings: 在搜索设置中支持配置与测试 Magpie 网关，并在模型设置中支持 Magpie 自定义网关复用

## Impact

- 涉及文件：`src/server/web-search.ts`、`src/server/provider-config.ts`、`src/app/providerSettings.ts`、`src/app/ui/WebSearchSettingsSection.tsx`、`src/app/ui/ProviderSettingsSection.tsx` 及对应单元测试。
- 不修改 `src/shared/` 公共类型，不影响既有搜索引擎与免密钥回退链（#299）的语义。
