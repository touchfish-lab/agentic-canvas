# 任务清单：command-palette-keyboard-nav

> 关联 Issue：#156 · E2E 功能点：F9.14 · 分支：`ux/w3-156`

## 1. OpenSpec 规格先行

- [x] 1.1 创建 `command-palette-keyboard-nav` OpenSpec 工件（proposal / specs / design / tasks）并通过严格校验

## 2. 命令面板键盘导航（`src/app/ui/CommandPalette.tsx`）

- [x] 2.1 高亮状态：打开时默认高亮第一项，`ArrowUp` / `ArrowDown` 循环移动，高亮项滚动到列表可见范围，查询变化后高亮回到第一项
- [x] 2.2 `Enter` 执行高亮项；查询无结果时无动作；输入法组字期间的按键不作用于面板
- [x] 2.3 鼠标悬停与键盘共用同一个高亮；指针静止时列表滚动、结果变化引起的补发鼠标事件不改变高亮
- [x] 2.4 `Esc`、遮罩与入口开关关闭时把焦点还给打开面板前的元素；执行命令而关闭时不归还；生命周期副作用只执行一次
- [x] 2.5 ARIA：输入框 `combobox`、列表 `listbox`、条目 `option` + `aria-selected`、`aria-activedescendant`

## 3. 行尾快捷键徽标与高亮样式

- [x] 3.1 `CommandItem` 增加 `shortcut` 按键记号；`src/app/App.tsx` 中「进入 / 退出专注无界模式」「查看快捷键」两条命令把快捷键从 `hint` 改挂到 `shortcut`
- [x] 3.2 行尾快捷键徽标样式（与帮助面板按键徽标同一种写法，字号 12px）；高亮态样式（主题强调色描边，高亮项内文字随主题取色，8 套预设下对比度不低于 3:1）

## 4. 测试与全量校验

- [x] 4.1 组件级单测 `src/app/ui/__tests__/CommandPalette.test.tsx`（高亮与方向键、查询与无结果、鼠标悬停同步、Esc 与焦点归还、行尾快捷键徽标、ARIA 与输入法）
- [x] 4.2 App 级集成单测 `src/app/__tests__/command-palette-keyboard-nav.test.tsx`（键盘进入 / 退出专注模式、面板背后画布不变、焦点归还、与帮助面板同口径）
- [x] 4.3 真机 E2E `e2e/specs/f9-ux-audit/issue-156-command-palette-keyboard-nav.spec.ts`（`@F9.14`），并在 `e2e/helpers/feature-matrix.ts` 末尾登记 `F9.14`
- [x] 4.4 既有用例同步：issue #157 中「快捷键写在归类说明里」的 3 处单测与 3 处 E2E 改为行尾徽标定位器
- [x] 4.5 全量门禁：`lint`、`format:check`、`typecheck`、`test`、`build`、`build:server`、`eval:mock`、`test:matrix`、`openspec validate --all --strict`、全量 Playwright E2E 全部通过
