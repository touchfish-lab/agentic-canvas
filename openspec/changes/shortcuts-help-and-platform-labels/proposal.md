# Proposal: 快捷键帮助面板、按平台显示的快捷键文案与 Ctrl+S 拦截

## 为什么做

应用已经实现了不少快捷键，但用户没有任何途径系统地学到它们，已有的提示也有几处不对（来源：2026-12-05 产品体验巡查，Windows 环境）：

- **没有帮助入口。** 代码里没有帮助面板、快捷键一览或首次引导。`Shift` 多选、方向键微调、`Ctrl/Cmd+A` 全选、`Esc` 取消选中完全没有出现在界面上，其余只散落在个别按钮的悬停提示里。
- **Windows 上显示 ⌘。** 侧栏搜索按钮固定渲染 `⌘K`，而同一个按钮的悬停提示写的是「Ctrl/Cmd+K」，代码里没有平台判定。
- **同一快捷键两种写法。** 命令面板里专注模式的提示是「Ctrl+Shift+F」，顶栏按钮的悬停提示是「专注无界模式 (Ctrl/Cmd+Shift+F)」。
- **Ctrl+S 没有处理。** 画布是自动保存的，但按习惯按下 `Ctrl+S` 会弹出浏览器的「保存网页」对话框。

目标：任何用户都能在一个地方查到全部快捷键；提示按平台显示且口径一致；`Ctrl+S` 不再弹出浏览器对话框。

## 改动范围

1. **平台判定与格式化工具 `src/app/shortcutLabel.ts`**：由 `navigator.userAgentData.platform` → `navigator.platform` → `navigator.userAgent` 依次判定键盘平台，把同一组按键格式化为当前平台的写法（macOS 为 ⌘ / ⇧ / ⌥ / ⌃，Windows 与 Linux 为 Ctrl / Shift / Alt）。
2. **替换写死的快捷键文案**：`Sidebar.tsx`、`App.tsx`、`SelectionToolbar.tsx`、`Inspector.tsx`、`FloatingToolbar.tsx`、`AgentPanel.tsx` 中的悬停提示、`<kbd>` 文案与输入框提示全部改为经格式化函数生成，不再手写。
3. **快捷键帮助面板 `src/app/ui/ShortcutsHelp.tsx`**：按「画布 / 全局 / 对话输入」分组列出全部已实现快捷键；入口为顶栏「?」图标、命令面板「查看快捷键」与按键 `?`。面板复用第 1 波（#144）的模态守卫 `src/canvas/interactions/modalGuard.ts`：`role="dialog" aria-modal="true"`、登记模态层并隔离其余界面、`Tab` 循环、`Esc` 关闭、焦点归还。
4. **`src/app/App.tsx`**：拦截 `Ctrl(Cmd)+S` 并显示「画布已自动保存」轻提示；首次进入工作台时给出一次指向帮助入口的轻提示（可关闭，记忆在本地偏好 `src/app/shortcutsHintPreference.ts`）。
5. **测试**：vitest 单测（平台判定与格式化、帮助面板清单、`Ctrl+S` 被 `preventDefault`、App 级集成）+ 一条 `@F9.15` 真机 E2E，并在 `e2e/helpers/feature-matrix.ts` 登记 `F9.15`。

## 非目标（Non-goals）

- 除 `Ctrl(Cmd)+S`（与帮助入口 `?`）外不新增快捷键，不改各快捷键的现有行为；
- 不修改 `src/shared/` 公共契约；
- 不改动命令面板自身的按键处理（上下键选择由另一条 issue 处理）；
- 保存失败时的真实状态提示由 #159 接管，本 change 只拦截按键并给出「已自动保存」提示，文案位置便于 #159 改写；
- 不统一治理全站既有小字号（由字号治理相关 issue 处理），但新增界面不引入小于 12px 的文字。

## 关联

- GitHub Issue: `#157`
- 增量规格：`specs/workbench-ui/spec.md`
- E2E 功能点：`F9.15`
