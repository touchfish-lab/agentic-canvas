# Proposal

## Why

M2 任务 5.2 的模式切换器只落在 `AgentPanel` 的 composer 头部一处。落地页与画布视图都只能**显示**模式，不能切换；落地页的 `src/app/ui/LandingHero.tsx:115` 更是把一个写死的字符串当成了模式标识：

```tsx
<span className="landing-model">Mock · M1</span>
```

`LandingHeroProps` 只有 `onSubmit` / `onStartBlank`，拿不到 `runtime`，所以无论 `.env` 配没配真实 provider，落地页都显示 `Mock · M1`。实测（配好 TokenHub 后）浏览器 DOM 中：

- 落地页：`combobox "Agent 模式"` 计数 `0`，模式文字为 `Mock · M1`；
- 画布视图：`combobox "Agent 模式"` 计数 `0`，模式胶囊为只读文本 `Mock`；
- 对话流：`combobox "Agent 模式"` 计数 `1`，可切换。

后果有两层：一是**误导**——用户配好了真实模型却看到 `Mock · M1`，会误判配置没生效（本次问题的实际触发路径）；二是**路径过长**——想换模型必须先提交一句话进入对话流，落地页上不存在切换入口。

## What Changes

- 新增 `src/app/ui/ModeSelect.tsx`：三个视图共用的模式选择器，统一 `aria-label="Agent 模式"`，`busy` 时 `disabled` 并给出「本轮结束后可切换模式」提示。**只有一种模式时不渲染选择器**，改为纯文本标签（沿用 `AgentPanel` 现有「避免 Mock-only 环境出现空交互」的约定）。
- `src/app/modeLabel.ts`：新增 `describeModeShort(runtimeLabel, model)`，给胶囊/标签场景输出短标签（`Mock` / `OpenAI · <model>`），与现有的完整文案 `describeMode` 并存。
- `src/app/ui/LandingHero.tsx`：props 增加 `modeLabel` / `modeOptions` / `activeMode` / `onModeChange`，把硬编码的 `Mock · M1` 换成 `ModeSelect`。
- `src/app/App.tsx`：向 `LandingHero` 传模式相关 props；画布视图的 `.mode-pill` 由只读 `<span>` 换成 `ModeSelect`；`Inspector` 的 `modeLabel` 继续用完整文案。
- `src/app/styles.css`：`.landing-model` 增加选择器态，`.mode-pill` 增加可交互态（hover/focus/disabled）。
- 测试：`modeLabel.test.ts` 补 `describeModeShort`；`app.test.tsx` 补落地页与画布视图的选择器出现/切换/未配置三分支；新增 `landing-mode.test.tsx` 锁定「落地页切换 → 首轮走真实 provider」。

不涉及 runtime、harness、session、context 与 `src/shared/` 任何类型。

## Capabilities

### New Capabilities

- `agent-mode-switch`：模式切换入口在全部视图的可达性与一致性契约。

### Modified Capabilities

无。

## Impact

- 代码：`src/app/ui/ModeSelect.tsx`（新增，约 40 行）、`src/app/ui/LandingHero.tsx`（道具 + 渲染，约 15 行）、`src/app/App.tsx`（两处传参与一处替换，约 12 行）、`src/app/modeLabel.ts`（新增一个纯函数）、`src/app/styles.css`（两处样式）。
- 接口：`LandingHeroProps` 增加 4 个可选 props，既有调用方不传也能编译（缺省降级为纯文本）。
- 行为变更：落地页在配置了真实 provider 时会显示 `OpenAI · <model>` 而非写死的 `Mock · M1`；这是本次要修的正确行为。
- 测试：+3 到 +4 个用例；既有 `AgentPanelMode.test.tsx` 与 `app.test.tsx` 的模式相关断言不变。
- 风险：低。`AgentPanel` 的选择器行为不改；新增的 `ModeSelect` 复用现有 `composer-mode` 样式语义。切换仍经 `App` 的 `setModePreference` + `saveAgentMode`，持久化键不变，`AgentPanel` 的 `key={conversationKey-agentMode}` 重挂载行为也不变。
