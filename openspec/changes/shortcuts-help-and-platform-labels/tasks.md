# 任务清单：shortcuts-help-and-platform-labels

> 关联 Issue：#157 · 负责人：`SummerOneTwo` · E2E 功能点：`F9.15`

## 1. OpenSpec 规格先行

- [x] 1.1 创建 `shortcuts-help-and-platform-labels` 工件（proposal / specs / design / tasks），`openspec validate --strict` 通过
- [x] 1.2 规格增量覆盖 issue 全部六条验收标准（`workbench-ui`）

## 2. 平台判定、格式化与本地偏好

- [x] 2.1 新增 `src/app/shortcutLabel.ts`：三级信号的平台判定与快捷键格式化（macOS 显示 ⌘ / ⇧ / ⌥ / ⌃，Windows 与 Linux 显示 Ctrl / Shift / Alt）
- [x] 2.2 新增 `src/app/shortcutsHintPreference.ts`：首次提示「已看过」记录的本地读写（键名沿用 `ac::` 前缀）
- [x] 2.3 单测：平台判定（固定 `navigator.platform` / `userAgentData`）、格式化、偏好读写

## 3. 快捷键帮助面板

- [x] 3.1 新增 `src/app/shortcutCatalog.ts`：按「画布 / 全局 / 对话输入」分组的快捷键清单，逐条到源码核实
- [x] 3.2 新增 `src/app/ui/ShortcutsHelp.tsx`：复用 `modalGuard`（登记模态层、`inert` 隔离、`Tab` 循环、`Esc` 关闭、焦点归还）
- [x] 3.3 新增面板样式（正文 14px、最小 12px）与顶栏「?」图标
- [x] 3.4 单测：`ShortcutsHelp` 组件级（清单与分组、平台化按键、焦点循环、`Esc` / `?` 关闭、焦点归还、`inert` 标记）

## 4. 工作台接入

- [x] 4.1 `App.tsx`：顶栏「?」入口、命令面板「查看快捷键」、按键 `?` 打开帮助面板
- [x] 4.2 `App.tsx`：拦截 `Ctrl/Cmd+S` 并显示「画布已自动保存」轻提示，文案集中在便于 #159 改写的位置
- [x] 4.3 `App.tsx`：首次进入工作台的一次性帮助提示（可关闭、可直达帮助面板、记忆在本地偏好）
- [x] 4.4 替换 `Sidebar.tsx`、`App.tsx`、`SelectionToolbar.tsx`、`Inspector.tsx`、`FloatingToolbar.tsx`、`CommandPalette.tsx`、`AgentPanel.tsx` 中写死的快捷键文案（`AgentPanel.tsx` 的输入框提示由 `App.tsx` 经 `composerShortcutHint` 传入，面板层不引用 app 层）

## 5. 测试与全量校验

- [x] 5.1 单测（App 级）：固定 Windows / macOS 平台信号后断言界面不出现 / 出现 ⌘、四处写法一致、三个入口可用、`Ctrl+S` 被 `preventDefault` 并出现提示、首次提示的出现与不再出现
- [x] 5.2 真机 E2E：新增 `e2e/specs/f9-ux-audit/issue-157-shortcuts-help-platform-labels.spec.ts`（标签 `@F9.15`），并在 `e2e/helpers/feature-matrix.ts` 的 F9 区块登记 `F9.15`
- [x] 5.3 通过统一门禁（`lint`、`format:check`、`typecheck`、`test`、`build`、`build:server`、`eval:mock`、`test:matrix`、`openspec validate --all --strict`、全量 E2E），确认 `src/shared/` 零改动并提交
