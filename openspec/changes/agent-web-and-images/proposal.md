# Proposal

## Why

当前画布 Agent 只有模型知识，不能获取当前价格/参数，也不能接收用户截图/产品图；生成的产品内容因此容易保守或过时。用户要求参考 DSH 增加联网搜索与图片输入。

## What Changes

- 新增服务端 `/api/web-search`：使用 DeepSeek Anthropic-compatible 的原生 `web_search_20250305`，key 只在 server env；
- 新增 `web_search` 只读工具：多 query、来源去重、外部内容不可信标记；
- ToolExecutionSuccess 支持可选事务与结构化 output，供只读工具回传模型；
- Agent 输入框支持选择/粘贴图片，最多 4 张，单张 ≤2MB；
- 图片作为 provider image content block 发送（OpenAI-compatible / Anthropic），并写入 AgentSession 供后续轮次/刷新恢复；
- 用户消息展示图片缩略图；system prompt 要求直接识别图片，不要求用户再描述。

## Capabilities

### New Capabilities

- `web-search`：搜索、来源归一化、服务端 key 隔离、外部内容不可信。
- `image-input`：图片附件、provider 多模态输入、会话持久化与 UI 展示。

### Modified Capabilities

- `canvas-tools`：只读工具允许不产生事务，并返回结构化 output。

## Impact

- 代码：`src/server/web-search.ts`、`vite.config.ts`、`src/tools/builtin/web-search.ts`、`src/shared/tool-protocol.ts`、`src/shared/agent-runtime.ts`、`src/agent/panel/`、`src/agent/session/`、provider adapters。
- 配置：`OPENAI_API_KEY` 复用；可选 `WEB_SEARCH_BASE_URL` / `WEB_SEARCH_MODEL`。
- 测试：搜索 proxy/tool、图片 provider content、面板附件、会话恢复。
- 非目标：搜索 API 供应商切换、图片 OCR 独立服务；画布 ImageElement 由 `canvas-layout` change 承载。
