# m2-agent-harness 验收记录（5.4 / 6.2 / 6.3）

> 基线：`main` @ `3035850`（PR #37 合并后）。执行人：B 线。日期：2026-11-06。
> 关联 issue：#45（收口验证）、#46（取消/重试两处缺口修复）。

## 一、环境与口径

- mock 模式是这个仓库的默认形态，CI 不联外网；真实 provider 验证只在本地按需跑。
- key 只在 server 侧：`OPENAI_API_KEY` / `OPENAI_BASE_URL` 由 dev server 读取，浏览器侧永远看不到。
- 开发代理：`vite.config.ts` 的 `providerProxyPlugin` 把 `/api/*` 交给 `src/server/provider-proxy.ts` 的 `handleProviderProxy`（只接受 `/api/openai/`、`/api/anthropic/`，剥离客户端 `authorization`/`x-api-key` 后注入服务端 key）。

启动 dev server（本地）：

```bash
OPENAI_API_KEY=$DEEPSEEK_API_KEY \
OPENAI_BASE_URL=https://api.deepseek.com/v1 \
npx vite --port 5199 --strictPort
```

两个容易踩的坑（都真实遇到过，记下来省下一位的时间）：

1. 本机若设置了 `http_proxy`/`https_proxy` 而未设 `no_proxy`，`curl http://127.0.0.1:5199/...` 会被代理拦成 502、响应体为空，看起来像代理实现坏了。本地调试一律加 `--noproxy '*'`。
2. vite 默认监听 `localhost`（IPv6），用 `127.0.0.1` 连不上，curl 里写 `http://localhost:5199`。

## 二、6.2 真实 provider：自然语言 → 工具调用 → 画布更新

### 1. 通道与模型

```bash
curl --noproxy '*' -H "Authorization: Bearer $DEEPSEEK_API_KEY" \
  http://localhost:5199/api/openai/models
```

返回两个可选模型：`deepseek-flash`（DeepSeek-V4.1-Flash，context_window 1048576，max_output_tokens 393216）、`deepseek-v4-pro`（DeepSeek-V4-Pro）。请求里的 `model` 写 `deepseek-chat` 时，上游实际回 `deepseek-flash`。

### 2. 原始 tool-call 证据

对 `/api/openai/chat/completions` 直接发一条带 `tools` 的请求（同一段提示词，与面板用例等价的意图）：

- `finish_reason: tool_calls`
- `usage: { prompt_tokens: 299, completion_tokens: 69, total_tokens: 368 }`
- `tool_calls: ['create_elements']`
- `arguments` 头部：`{"elements": [{"type": "text", "x": 120, "y": 160, "text": "M2 真实 provider 验证"}]`

也就是：经过代理之后，模型确实按工具的 schema 产出结构化入参，而不是自由文本。

### 3. 面板侧受控用例

`src/app/__tests__/real-provider.e2e.test.tsx`（默认跳过，只有设了环境变量才跑）：

```bash
REAL_PROVIDER_BASE_URL=http://localhost:5199/api/openai \
REAL_PROVIDER_MODEL=deepseek-chat \
npx vitest run src/app/__tests__/real-provider.e2e.test.tsx
```

用例装配真实链路：`createCanvasStore()` → `createAppAssembly(store, { runtimeProvider: createOpenAICompatibleProvider({ baseURL }), runtimeConfig: { model, outputTokens: 1024 } })` → `render(<AgentPanel deps={panelDeps} initialPrompt="…创建文本元素…" />)`，然后断言：

- 执行记录里出现 `create_elements`；
- 画布元素数 ≥ 1；
- `transaction.origin === 'agent'`；
- 元素 `type === 'text'` 且 `text` 含「M2 真实 provider 验证」；
- 记录文案匹配 `/已创建 \d+ 个元素/`。

结果：通过（2.04s）。实际落库元素：

```json
{"id":"b3d5…","type":"text","position":{"x":120,"y":160},"size":{"width":260,"height":64},"style":{},"text":"M2 真实 provider 验证"}
```

结论：自然语言 → 模型 tool call → `ToolRegistry` → 真实 `CanvasStore`（单事务、origin=agent）→ 面板记录，整条链路在真实供应商上跑通；未配 key 时用例跳过，不影响 CI。

## 三、6.3 四条交互路径

面板的会话视图由 session 事件派生（`useAgentHarness`），所以每条路径都在 jsdom 里按用户操作走一遍，而不是只测 harness：

| 路径 | 用例 | 断言要点 |
| --- | --- | --- |
| 取消 | `AgentPanel.test.tsx`「取消:点停止后本轮终止…」 | 点「停止」→ 迟到工具结果不再 `runtime.resume`；`role="status"` 显示「本轮已停止」；发送按钮回归、输入框可用；下次发送清掉提示 |
| 失败重试 | 同文件「失败重试:点重试复用上一轮输入…」 | alert 内点「重试」→ 新一轮正常开始；用户气泡只有一条；localStorage 里 `user` 事件只有一条 |
| 刷新恢复 | `AgentPanel.test.tsx:257`（已有） | 刷新后从 session 重建消息与执行记录，running 记录按 turn 事件收尾（7.9） |
| 画布切换 | `AgentPanel.test.tsx:238`、`app.test.tsx` 切/关画布、`assembly.test.ts:95` | 切画布不串消息；旧画布的 episode/turn 写入被代际守卫拒绝 |

### 这一轮修掉的两个缺口（issue #46）

1. **停止后没有可见反馈**：`src/agent/harness/harness.ts` 在 `await executeTool` 之后先 emit `tool-finished`，再检查 `signal.aborted`；如果停止发生在结果回传之后，记录已经翻成「成功」，`turn-aborted` 又没有 running 项可关，界面就静止了。修法：`useAgentHarness` 在 `turn-aborted` 时给出 `notice`，面板用 `role="status"` 显示「本轮已停止,可以重新输入或点重试」。
2. **重试会让用户消息重复**：`retry()` 走 `send(lastInput)` 会再发 `turn-started`，`SessionRecorder` 与面板都会再记一条 user。修法：`turn-started` 增加可选 `retry` 标记，`retry()` 传 `{ retry: true }`，两侧见到标记就不再追加用户消息。会话存储格式不变（没有新增事件 kind），旧快照不受影响。

## 四、5.4 M1 链路回归

`src/app/__tests__/m1-e2e.test.tsx` 在 M2 代码上仍然通过：Mock 脚本 → `create_elements` → registry → 真实 store → 订阅 → 面板记录（6 个元素、`transaction_applied` 事件 origin=agent、快照引用一致）。M1 的 7.1 勾选归属 C 线，这里只作为回归证据，不代签。

## 五、本地门禁

```bash
npm test          # 43 passed | 1 skipped（44 文件），360 passed | 1 skipped
npm run lint
npm run format:check
npm run typecheck
npm run build
```

全绿。真实 provider 用例在没有 `REAL_PROVIDER_BASE_URL` 时跳过，CI 不需要任何 key。
