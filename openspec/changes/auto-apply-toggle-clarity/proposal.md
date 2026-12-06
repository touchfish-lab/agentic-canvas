# Proposal: 「自动应用 / 改动前先预览」应用方式开关如实反映当前生效模式

## 为什么做

AI 输入框上方的「自动应用」开关（`data-testid="preview-mode-toggle"`）现状与它实际表达的意思相反：

- 默认配置是自动应用（`dryRunPreview: false`），Agent 的改动直接写入画布，不需要逐次确认；
- 但开关此时显示为「自动应用」且**没有激活样式**（`aria-pressed="false"`），与旁边同样是未激活外观的「模型参数」并排，看上去像一个没打开的选项；
- 悬停提示固定写着「开启后 Agent 修改画布前会先展示半透明预览并等待确认」，描述的是另一种状态。

用户看到的是一个叫「自动应用」的、看起来没开的开关，无法判断 Agent 接下来的改动会不会先让自己确认。

目标：这个控件一眼能看出当前是哪种模式，点了会变成什么。

## 改动范围

1. **`src/agent/panel/AgentPanel.tsx`**：把「单颗按钮 + 文案随模式变化」的开关改为两选项模式开关「自动应用 | 改动前先预览」（同一个 `role="group"`）。生效中的模式带激活样式且 `aria-pressed="true"`，另一项为未激活样式且 `aria-pressed="false"`；悬停提示描述当前模式或点击后切换到的模式。保留 `data-testid="preview-mode-toggle"`（挂在「改动前先预览」选项上），新增 `auto-apply-mode-toggle` 与 `apply-mode-switch`。
2. **`src/app/styles/workbench.css`、`src/app/styles/themes.css`**：模式开关的激活 / 未激活样式由主题 token（`--ac-accent` / `--ac-accent-text` / `--ac-muted` / `--ac-panel-2` / `--ac-line`）驱动，在 8 套主题预设下激活项与未激活项均可区分，文字对比度不低于 3:1。
3. **右侧协作舱与全屏专注对话视图**：两处入口复用同一个 `AgentPanel` 与同一份 `dryRunPreview` 偏好，显示一致。

## 非目标（Non-goals）

- 不改预览 / 确认流程本身的行为（`useAgentHarness` 的 dryRun 拦截、批量删除保护、确认卡与批准 / 拒绝逻辑均不动）；
- 不改其它输入框控件（思考强度、模型参数等）的样式：既有 `.composer-pill-toggle` 规则保持原样，模式开关使用独立的新类名；
- 不改设置抽屉里的「AI 改写前预览确认」开关（同一偏好的第三个入口，不在本 issue 范围）；
- 不修改 `src/shared/` 公共契约。

## 关联

- GitHub Issue: `#158`
- 增量规格：`specs/agent-panel/spec.md`
- E2E 功能点：`F9.16`（`e2e/specs/f9-ux-audit/issue-158-apply-mode-switch.spec.ts`）
