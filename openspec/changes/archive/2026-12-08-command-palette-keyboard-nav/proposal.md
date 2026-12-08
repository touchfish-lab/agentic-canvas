# Proposal: 命令面板键盘导航、行尾快捷键与焦点归还

## 为什么做

全局命令面板（`Ctrl/Cmd+K`）的输入框只处理一种按键：`Enter`，并且固定执行第一条结果；面板里没有上下键导航，也没有高亮项。第二条及以后的命令只能用鼠标点，纯键盘用户必须继续输入，把目标过滤到第一位才能回车。面板里有二十来条命令（右侧面板 ×3、主题 ×8、体检、导出 ×3、新建画布、专注模式、查看快捷键、展示页），对一个以 `Ctrl+K` 唤起的命令面板来说，这是核心交互缺失。

来源：2026-12-05 产品体验巡查（`main@8b50119`，Mock 模式）。

目标：命令面板支持完整的键盘操作——默认高亮第一项、上下键循环选择、回车执行高亮项、鼠标与键盘共用同一个高亮、`Esc` 关闭并归还焦点、行尾显示快捷键。

## 改动范围

1. **`src/app/ui/CommandPalette.tsx`**：
   - 高亮状态：打开时默认高亮第一项；`ArrowUp` / `ArrowDown` 在结果中循环移动并把高亮项滚动到可见；查询变化后高亮回到新的第一项。
   - `Enter` 执行当前高亮项，查询无结果时不做任何事；输入法组字期间的按键不作用于面板。
   - 鼠标悬停与键盘共用同一个高亮：指针移到条目上高亮跟过去，移开后方向键从悬停项继续；指针静止时，列表滚动或结果变化引起的补发鼠标事件不改变高亮。
   - `Esc` 关闭并把焦点还给打开面板前的元素；点击遮罩空白处、经入口开关关闭时同样归还；执行命令而关闭时不归还。
   - ARIA：输入框声明为 `combobox`，列表为 `listbox`，条目为带 `aria-selected` 的 `option`，`aria-activedescendant` 指向高亮项。
   - `CommandItem` 新增可选的 `shortcut`（按键记号）；有快捷键的命令在行尾显示按键徽标，文案经 `shortcutLabel` 按平台格式化。
2. **`src/app/App.tsx`**：「进入 / 退出专注无界模式」与「查看快捷键」两条命令把快捷键从归类说明（`hint`）改挂到 `shortcut`，命令集合与顺序不变。
3. **`src/app/styles/workbench.css`**：高亮态样式（原有悬停底色 + 主题强调色描边，8 套预设下与面板底色对比度不低于 3:1）；行尾快捷键徽标样式（与帮助面板按键徽标同一种写法，字号 12px）。
4. **测试**：vitest 组件级单测与 App 级集成单测；一条 `@F9.14` 真机 E2E（`e2e/specs/f9-ux-audit/issue-156-command-palette-keyboard-nav.spec.ts`），并在 `e2e/helpers/feature-matrix.ts` 登记 `F9.14`。

## 非目标（Non-goals）

- 不改命令集合、命令顺序与搜索匹配规则（匹配范围仍是名称加行尾说明文字，快捷键文案在改动前后都可被搜到）。
- 不改面板的布局、配色与整体视觉风格；只新增高亮态与快捷键徽标两处样式。
- 不改既有 `data-testid`、类名 `.command-item` / `.command-item-hint` 与按钮文案；既有用例只把「快捷键写在归类说明里」的定位器改为行尾徽标。
- 不为命令面板新增模态层登记、`Tab` 焦点循环或背景 `inert` 隔离（面板本身已是 `aria-modal` 弹窗，全局与画布快捷键在面板打开期间已被 `hasOpenModal()` 屏蔽；焦点循环与隔离不在本 issue 范围）。
- 不修改 `src/shared/` 公共契约。
- 不统一治理面板里既有的小字号（归类标签 11px、归类说明 11.5px），由字号治理相关 issue 处理；本次新增的徽标不小于 12px。
- 不改 `e2e/helpers/a11y.ts` 与 `src/canvas/elementDisplayName.ts`。

## 关联

- GitHub Issue: `#156`
- 增量规格：`specs/workbench-ui/spec.md`
- E2E 功能点：`F9.14`
- 前置：`#157`（`src/app/shortcutLabel.ts` 平台化快捷键文案、快捷键帮助面板与 `shortcutCatalog.ts`）、`#144`（模态守卫 `src/canvas/interactions/modalGuard.ts` 的 `canReceiveFocus` 与 `hasOpenModal()` 口径）
