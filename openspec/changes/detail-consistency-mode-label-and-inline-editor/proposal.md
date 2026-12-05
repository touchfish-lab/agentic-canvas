# Proposal: 细节一致性——模式名全角括号与就地编辑跟随画布主题

## 为什么做

2026-12-05 产品体验巡查（`main@8b50119`，Mock 模式）发现两处不影响功能、但会被注意到的细节：

- **括号不统一。** 模式名里的括号是半角（`src/app/App.tsx` 的 `modeOptions` 里，`Mock` 后面用半角括号包住「离线演示」）；界面其余中文文案都是全角，例如「生成示例流程图」输入框提示里的「（支持粘贴参考图）」。
- **就地编辑时节点变成白底。** 深色主题下双击节点进入文字编辑，节点底色立刻变成白色、文字变深色（`src/canvas/interactions/InlineTextEditor.tsx` 的编辑态样式写死为白底深字，没有跟随主题），在深色画布上非常突兀；确认或取消后又变回深色。

目标：这两处与周围保持一致。

## 改动范围

1. **模式名括号统一为全角**：`src/app/App.tsx` 中 Mock 候选模式名改为「Mock（离线演示）」；引用旧写法的单测夹具同步更新；新增单测锁定落地页与工作台顶栏实际渲染出来的模式名。
2. **就地编辑器配色跟随画布视觉主题**：`src/canvas/interactions/InlineTextEditor.tsx` 新增 `canvasTheme` 入参，编辑态底色取画布纸面色、文字色取主题默认墨色；`src/app/App.tsx` 把当前生效主题的画布视觉配置透传给编辑器。
3. **测试**：组件级单测与 App 接线单测；真机 E2E `e2e/specs/f9-ux-audit/issue-164-mode-label-and-inline-editor.spec.ts`（`@F9.22`）在 8 套主题预设下实测编辑态文字对比度并锁定模式名文案；功能矩阵登记 `F9.22`。
4. **规格**：`canvas-interactions` 新增「就地文本编辑器配色跟随画布视觉主题」需求；`agent-panel` 新增「模式候选名称使用全角标点」需求，并把既有场景中的模式名写法同步为全角括号。

## 非目标（Non-goals）

- 不改编辑器的交互行为（提交、取消、失焦提交、光标置尾、输入法组合中的回车）。
- 不改编辑框的钴蓝边框与投影。
- 不处理空编辑框占位提示文字的颜色（见 `design.md` 第 6 节的实测记录）。
- 退出展示页后地址栏残留参数的问题已在 #151 中处理，不在本次范围。
- `src/agent/runtime/mock-planner.ts` 的回复文案归 #149。
- 不修改 `src/shared/`、`README.md`、`AGENTS.md` 与 `docs/`。

## 关联

- GitHub Issue: #164
- 增量规格：`specs/canvas-interactions/spec.md`、`specs/agent-panel/spec.md`
- 说明：issue 原文建议并入 #143（深色主题对比度）对应的 change 作为收尾任务；本次按编排拆为独立 change 交付，与 #143 等对比度修复互不依赖。
