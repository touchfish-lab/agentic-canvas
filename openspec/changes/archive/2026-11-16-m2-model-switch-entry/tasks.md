# m2-model-switch-entry:任务清单

> 前置：issue #56；关联 issue #39（模式切换与持久化键已落地）、issue #57（视觉改造，并入本 change）。

## 1. 公共组件与文案

- [x] 1.1 新增 `ModeSelect`（初版 `src/app/ui/`，7.1 迁至 `src/agent/panel/`）：统一 `aria-label="Agent 模式"`、`busy` 禁用与 title、单选项时降级为 `fallbackLabel` 文本
- [x] 1.2 `src/app/modeLabel.ts` 新增 `describeModeShort`（Mock 分支不带「模式」二字，其余与 `describeMode` 同规则）
- [x] 1.3 `src/app/__tests__/modeLabel.test.ts` 补 `describeModeShort` 三分支用例

## 2. 落地页

- [x] 2.1 `LandingHeroProps` 增加 `modeLabel` / `modeOptions` / `activeMode` / `onModeChange`（全部可选，缺省降级为纯文本）
- [x] 2.2 把 `src/app/ui/LandingHero.tsx:115` 的硬编码 `Mock · M1` 换成 `ModeSelect`
- [x] 2.3 确认选择器的 `onChange` 与表单提交互不影响：切换模式不触发 `onSubmit`、不启动 turn、不触发 `onStartBlank`

## 3. 画布视图

- [x] 3.1 `src/app/App.tsx:677` 的 `.mode-pill` 由只读 `<span>` 换成 `ModeSelect`
- [x] 3.2 `App.tsx:611` 向 `LandingHero` 传模式 props
- [x] 3.3 `Inspector` 的 `modeLabel` 保持完整文案不变

## 4. 样式

- [x] 4.1 `.landing-model` 增加 `<select>` 态：`appearance`、字号、内边距、hover/focus/disabled
- [x] 4.2 `.mode-pill` 增加可交互态，保持与现有胶囊视觉一致

## 5. 测试

- [x] 5.1 `src/app/__tests__/app.test.tsx`：落地页在选择器上切换后写入 `AGENT_MODE_KEY`，且不启动 turn
- [x] 5.2 `src/app/__tests__/app.test.tsx`：未配置 provider 时落地页与画布视图均无 `combobox`，显示 `Mock`
- [x] 5.3 `src/app/__tests__/app.test.tsx`：画布视图切换后 `Inspector` 模式标签同步
- [x] 5.4 新增 `src/app/__tests__/landing-mode.test.tsx`：落地页切到真实模式 → 提交指令 → 首个 turn 使用真实 provider

## 6. 验收

- [x] 6.1 本地门禁全绿：`npm test`、`npm run lint`、`npm run format:check`、`npm run typecheck`、`npm run build`
- [x] 6.2 手工验证：`.env` 配 TokenHub → 落地页见 `OpenAI · deepseek/deepseek-flash` → 切换 → 提交 → 执行记录来自真实 provider → 刷新后模式保留
- [x] 6.3 `openspec validate m2-model-switch-entry` 通过

## 7. 视觉改造（issue #57）

- [x] 7.1 `ModeSelect` 迁至 `src/agent/panel/`：面板层不应反向依赖 `app/ui`，由 `panel/index` 统一导出
- [x] 7.2 `ModeSelect` 改为自定义触发器 + 弹层，保留视觉隐藏的原生 `select` 作为无障碍/测试语义层；新增 `description` 副标题
- [x] 7.3 新增「深色外壳 + 浅色画布」设计 token 与覆盖规则（`.app-shell.is-workspace` 作用域，落地页不受影响）
- [x] 7.4 侧栏、顶栏、画布舞台、检查器、消息流、执行记录全部深色化；修复消息文字在深底上不可读
- [x] 7.5 新增 `SettingsDrawer`：模型切换 / 环境光效开关 / 清空数据三段，Esc 与遮罩关闭
- [x] 7.6 `Sidebar` 设置按钮解除 `disabled`；`useAmbientPalette` 支持 `enabled` 开关
- [x] 7.7 `AgentPanel` composer 的原生 `select` 改用 `ModeSelect`
- [x] 7.8 浏览器实测：工作台深色、落地页浅色、三处下拉、设置抽屉、设置内切模型三处同步
- [x] 7.9 设置抽屉补齐（B 侧 review 三条 BLOCKER）：
  - 新增 `src/app/__tests__/settings-drawer.test.tsx` 四条用例：打开/遮罩关闭/Esc 关闭、无真实 provider 时降级提示与页脚短标签、环境光效持久化、清空二次确认
  - 新增 `src/app/ambientPreference.ts`：环境光效偏好持久化（`ac::app::ambient::v1`，损坏值回落默认、存储不可用静默失败）
  - `SettingsDrawer` 新增 `runtimeLabel` / `runtimeModel` 原始 props，页脚短标签不再二次拼接模型名
  - 四处次级文字色（`.settings-label` / `.settings-note` / `.settings-empty` / `.settings-foot`）提到 `#8b93a3`，满足对比度 MUST
