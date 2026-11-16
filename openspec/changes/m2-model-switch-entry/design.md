# 设计：模式切换入口下沉

## 背景

模式状态在 `src/app/App.tsx` 已由 `modePreference`（`ac::agent::mode::v1`）+ `resolveAgentMode` 统一持有，`onModeChange` 的写入路径也已存在。缺的只是**渲染位置**：只有 `AgentPanel` 内部渲染了 `select`。

因此本次不改状态模型，只把「选择器」这一 UI 元素抽出来复用，避免三处各写一份 `select` 导致 `aria-label`、禁用条件、降级规则不一致。

## D1：新增 `ModeSelect` 组件而非复制 `select`

`AgentPanel` 里现有的是内联 `<select>`，带三件事：

1. `aria-label="Agent 模式"`（测试与无障碍都依赖它）；
2. `modeOptions !== undefined && modeOptions.length > 1` 才渲染，否则不出现空交互；
3. `busy` 时 `disabled`，`title` 给出「本轮结束后可切换模式」。

三处若各写一份，规则很容易漂移。抽出 `ModeSelect`，把这三条固定在组件里，`AgentPanel` 后续也可复用（本次不改它，避免扩大 diff）。

组件签名：

```ts
interface ModeSelectProps {
  readonly options: readonly { readonly value: string; readonly label: string }[]
  readonly value: string
  readonly onChange: (value: string) => void
  readonly busy?: boolean
  /** 只有一种模式时的降级文案；为空串则不渲染 */
  readonly fallbackLabel: string
  readonly className?: string
}
```

`fallbackLabel` 而不是让调用方自己判断：三个视图的「只有一种模式」降级文案不一定相同（落地页想显示 `Mock`，画布胶囊想显示 `Mock`），但判断逻辑必须一致，所以由组件统一判断、调用方只提供文案。

## D2：`describeModeShort` 与 `describeMode` 并存

现有 `describeMode` 输出的是**完整句子**（`Mock 模式` / `OpenAI · <model>`），用在 composer 副标题和 `Inspector` 里是合适的；但塞进落地页那行小字或画布胶囊会太长（模型名可能很长，例如 `deepseek/deepseek-flash`）。

新增 `describeModeShort`：

| 输入 | 输出 |
| --- | --- |
| `describeModeShort('Mock')` | `Mock` |
| `describeModeShort('OpenAI', 'gpt-4o-mini')` | `OpenAI · gpt-4o-mini` |
| `describeModeShort('OpenAI')` | `OpenAI · 默认模型` |

与 `describeMode` 的差异仅在于 Mock 分支不带「模式」二字。两者共用同一套空串/空白裁剪逻辑。

选择器 `option` 的 label 仍用 `describeMode` 的完整形式（`App.tsx` 的 `modeOptions` 已如此构造），`describeModeShort` 只用于 selector 之外的降级文本。

## D3：切换语义与重挂载

切换模式后：

- `setModePreference` 更新 state → `agentMode` 变化 → `panelDeps` 经 `useMemo` 重建（`[store, agentMode, runtime]`）→ `AgentPanel` 的 `key={conversationKey-agentMode}` 变化 → 面板重挂载；
- 重挂载从 `AgentSession` 的持久化事件重建消息与执行记录，因此**切换不丢会话**（已由现有实现保证，本次不新增机制）；
- 落地页切换时 `AgentPanel` 尚未挂载，只是把偏好写进 state + localStorage，进入工作区后第一次装配即用新模式。

一个需要刻意保持的点：**落地页的切换不能启动 turn**。`LandingHero` 的 `submit` 与 `onModeChange` 是两条独立路径，选择器必须放在 `<form>` 内但不带 `type="submit"`（`<select>` 天然不是 submit，无需干预），且不能触发 `onStartBlank`。

## D4：未配置真实 provider 时的行为

`runtime.runtimeProvider === undefined` 时 `modeOptions` 只有一项（`App.tsx:192-198`），此时：

- 不渲染 `select`，避免点开只有一项的下拉框；
- 显示 `describeModeShort(runtimeLabel, runtimeModel)`，即 `Mock`。

这条与 `AgentPanel` 的现有约定一致，测试里已有对应断言（`AgentPanelMode.test.tsx` 第 3 个用例），新组件沿用。

## D5：不改 `AgentPanel`

`AgentPanel` 内部的选择器仍有其价值：dock 变体（画布底部浮层）的 composer 可能不在 `ModeSelect` 的覆盖范围内。本次不动它，避免把 B 线已验证的 M2 5.2 行为卷进重写。若后续想让 `AgentPanel` 也用 `ModeSelect`，是一次独立的小重构。

## 风险

- **样式冲突**：`.landing-model` 与 `.mode-pill` 现有样式是给纯文本的，改成 `<select>` 后需要覆盖 `appearance`、字号、内边距。落地页背景是渐变光效，选深色或浅色会影响对比度，需实测。
- **测试脆弱性**：新增 `combobox` 后，`app.test.tsx` 里 `getByRole('combobox', { name: 'Agent 模式' })` 可能匹配到多个（落地页 + 面板）。落地页只在 `!started` 时渲染，面板只在 `started` 时渲染，二者互斥，理论上不会同时出现；测试用例需分别断言而不是共用。
