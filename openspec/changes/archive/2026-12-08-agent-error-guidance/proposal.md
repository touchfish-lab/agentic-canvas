# Proposal: 供应商请求失败的可读错误与设置引导

## 为什么做

选择真实模型后，如果服务端没有可用的 API Key，服务端会返回 401 与中文说明「OPENAI_API_KEY 未配置」，但客户端把它统一包装成「OpenAI-compatible 请求失败: HTTP 401」（Anthropic 分支同理）。界面上只有一个带「重试」按钮的错误气泡：没有说明原因，也没有去设置的入口，用户只知道「失败了」，不知道该做什么。模型名不存在（404）、限流（429）、服务端 5xx、网络断开走的是同一条包装路径，同样只有状态码。

目标：错误信息告诉用户「发生了什么、该做什么」，并把用户送到能解决问题的位置。

## 改动范围

1. **provider 适配层保留状态码与服务端说明**：
   - `src/agent/runtime/providers/openai.ts`、`anthropic.ts`：HTTP 响应非 2xx 时不再包装成「请求失败: HTTP N」，而是解析响应体里的服务端说明，保留状态码与完整响应体，按状态码归类；流在结束标记之前中断时按「连接中断」归类。
2. **集中映射模块**：新增 `src/agent/runtime/providerErrors.ts`，集中状态码到失败类别的映射、各类别的可读文案与建议动作、服务端错误体的解析、错误文案的编排与还原、复制用的错误详情格式；`src/agent/runtime/providers/runtime.ts` 在捕获出口把连接类错误编排成可读文案。
3. **错误气泡**：`src/agent/panel/AgentPanel.tsx` 把可读文案还原为「发生了什么 / 建议动作 / 服务端原文与状态码」，401 / 403 时提供「打开设置」，供应商失败提供「复制错误详情」；「重试」按钮的出现条件与行为不变。
4. **应用层接线**：`src/app/App.tsx` 以回调属性把「打开设置」传给面板，并持有「打开后定位到供应商配置」的状态；`src/app/ui/SettingsDrawer.tsx` 新增可选 `locate` 属性，打开时滚动到供应商配置卡片并把键盘焦点移到 API Key 输入框；`src/app/styles.css` 调整错误气泡布局与字号。

## 非目标（Non-goals）

- **不修改 `src/shared/`** 公共类型与跨端契约（`AgentError` 仍只有 `code` / `message` / `retryable`）。
- **不改重试策略、熔断与步数上限**；错误事件的可重试标记保持不变。
- **不改服务端代理的行为**（`src/server/` 零改动），`src/server/__tests__` 既有的 401 用例保持通过。
- 不处理 HTTP 200 的流内部 `error` 事件（Anthropic `overloaded_error` 等）的文案编排，沿用现状。
- 不改会话持久化格式（错误条目仍只落 `message` 与 `retryable`）。
- 不统一治理全站字号下限，只保证本次新增与改动的界面文字不小于 12px。
- 不新增「Agent 层产品代码 → `src/app` 模块」的引用。

## 关联

- GitHub Issue: `#165`
- 增量规格：`specs/agent-runtime/spec.md`、`specs/agent-panel/spec.md`
