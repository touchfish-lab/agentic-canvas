# Design: in-app-provider-settings

## 1. 服务端安全存储与配置优先级

- 新增 `src/server/provider-config.ts`，导出 `PROVIDER_PRESETS`、`createProviderConfigStore` 与 HTTP 处理器 `handleProviderSettings`、`handleProviderTest`、`isLoopbackAddress`。
- 存储文件默认位于 `resolve(process.cwd(), '.data/provider-config.json')`（支持通过 `AGENTIC_PROVIDER_CONFIG_PATH` 或构造参数覆盖，便于测试隔离）。目录以 `0700` 创建，文件经由同目录临时文件 `chmod 0600` 后原子 `rename` 替换，防止半写损坏与权限泄露。
- 有效配置合并优先级：
  1. 应用内 `.data/provider-config.json` 中显式保存的配置（`source: 'file'`）；
  2. 未保存或已清除时，回退至进程环境变量 `.env`（`source: 'env'`）；
  3. 均未配置时，`source: 'none'`，前端仅提供 Mock 演示模式。
- `reuseForSearch`（默认 `true`）与 `reuseForVision`（默认 `true`）在当前激活协议为 `openai-compatible` 且未设置独立专用环境变量时，自动复用当前激活的 `apiKey` 与 `baseURL` 驱动 `/api/web-search`、`/api/vision` 与 `/api/embeddings`。

## 2. 访问控制与密钥防泄露

- **绝不泄露明文**：`GET /api/settings/providers` 仅返回 `hasApiKey: boolean` 与 `apiKeyMasked: string`（如 `sk-***9f2a`），前端永远不从服务端读取或向浏览器本地存储写入明文 Key。
- **本机写保护**：`PUT /api/settings/providers` 与 `DELETE /api/settings/providers` 校验客户端地址为本机回环（`127.0.0.1`、`::1`、`::ffff:127.0.0.1`，除非显式设置 `ALLOW_REMOTE_PROVIDER_CONFIG=1`），非本机写请求一律返回 `403`。
- **增量更新语义**：`PUT` 请求体未携带 `apiKey`（或为空字符串且 `clearApiKey !== true`）时，仅更新 `preset / protocol / baseURL / model / reuseForSearch / reuseForVision` 并保留已保存的 Key；当需要清除本地配置时可传 `resetToEnv: true` 或 `clearApiKey: true`。

## 3. 上游连通性检测（`POST /api/settings/providers/test`）

- 支持使用草稿表单中的未保存参数进行测试；若草稿中未填 `apiKey`，则自动回退到当前已保存或 `.env` 中的有效 Key（Ollama 预设无 Key 时自动使用 `'ollama'` 占位令牌）。
- 使用 10 秒 `AbortSignal.timeout(10_000)` 发起最小 token 探测：
  - `openai-compatible`：`POST ${baseURL}/chat/completions`（`max_tokens: 1`, `stream: false`）；
  - `anthropic`：`POST ${baseURL}/messages`（`max_tokens: 1`, `anthropic-version: 2023-06-01`）。
- 统一返回 `{ ok, status, latencyMs, message, model }`，将 401/403、404、402/429、超时/DNS 故障翻译为面向普通用户的清晰中文排查提示。

## 4. 前端热切换架构

- 新增 `src/app/providerSettings.ts` 封装 `/api/settings/providers` 与 `/api/settings/providers/test` 客户端方法及预设常量镜像，提供 `buildRuntimeFromServerSettings(settings)` 工厂。
- `src/app/App.tsx` 持有 `serverProviderSettings` 状态：
  - 首屏挂载异步拉取 `GET /api/settings/providers`（离线或单测环境请求不可用时静默回退到 `configuredRuntime()`，保持零破坏）；
  - 当服务端返回 `configured: true` 时，`activeRuntime` 自动热切换为对应 `createOpenAICompatibleProvider('/api/openai')` 或 `createAnthropicProvider('/api/anthropic')`，并使用供应商可读名（如 `DeepSeek` / `OpenAI` / `Anthropic` / `OpenRouter` / `Ollama`）与当前模型名；
  - 用户在 `SettingsDrawer` 保存成功时，若当前仍处于 `mock` 模式则自动切至 `real` 模式并持久化 `AGENT_MODE_KEY`，无需刷新页面即可立刻对话。
