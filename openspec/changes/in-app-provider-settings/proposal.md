# Proposal: 应用内供应商与 API Key 配置及服务端热生效（in-app-provider-settings）

> 关联 Issue：#122

## Why

当前配置真实大模型供应商必须手工编辑 `.env` 并重启服务，且需要同时理解前端 `VITE_AGENT_PROVIDER` / `VITE_AGENT_MODEL` 与后端 `OPENAI_API_KEY` / `OPENAI_BASE_URL` / `ANTHROPIC_API_KEY` / `VISION_API_KEY` 等多组环境变量，对普通用户门槛极高。参考 DeepSeek Harness 的应用内设置体验，应让用户直接在工作台「设置」抽屉中点选常用供应商预设（DeepSeek / OpenAI / Anthropic / OpenRouter / Ollama 本地 / 自定义）、填写 API Key 与模型名，一键「测试连接」并「保存并启用」，全程由服务端安全存储并即时热生效。

## What Changes

1. **服务端动态供应商配置存储与 API（`src/server/provider-config.ts`）**
   - 将应用内保存的供应商配置以原子写入、`0600` 权限落盘至 `.data/provider-config.json`（已纳入 `.gitignore`），与进程环境变量按「应用内保存优先，清除后回退 `.env`」合并；
   - 提供 `GET /api/settings/providers`（脱敏状态，永不返回明文 Key）、`PUT /api/settings/providers`（仅允许 loopback 本机写入，支持增量保留已有 Key 或显式清除）、`POST /api/settings/providers/test`（服务端代发轻量探测请求并返回延迟与友好中文诊断）；
   - 开启复用开关时，自动将已配置的 Key 与 Base URL 复用于 `/api/web-search`、`/api/vision` 与 `/api/embeddings`。
2. **双服务端热生效接线（`src/server/index.ts` & `vite.config.ts`）**
   - 独立 Node 服务端与 Vite 开发/预览中间件共用同一 `ProviderConfigStore`，每个代理请求按最新有效配置解析上游地址与密钥，保存后毫秒级热生效，无需重启服务。
3. **应用内供应商配置 UI 与前端热切换（`src/app/providerSettings.ts`、`src/app/ui/ProviderSettingsSection.tsx`、`SettingsDrawer.tsx`、`App.tsx`）**
   - 应用启动时拉取 `/api/settings/providers` 同步服务端已配置供应商并动态装配 `AgentRuntimeProvider`；
   - 在设置抽屉中提供供应商预设芯片、Base URL、带显隐切换的 API Key 输入、模型快捷选择、「测试连接」「保存并启用」「清除本地密钥」操作，保存后立即激活真实模型模式并刷新顶栏/落地页模式胶囊。

## Non-Goals

- 不改动 `src/shared/` 任何公共类型；
- 不将明文 API Key 存入浏览器 `localStorage` / `sessionStorage`，也不在任何 GET 接口返回明文密钥。
