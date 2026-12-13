## Why
#259 需要在保持 Vite + React 19 架构与原有全部工作台视觉样式、8 套主题预设不变的前提下，引入 Tailwind CSS v4 与 Radix UI / shadcn 无障碍原语组件库，并对过于臃肿的 `App.tsx` 进行 UI 模块化拆分。

## What Changes
- 引入 `tailwindcss`、`@tailwindcss/vite`、`radix-ui`、`class-variance-authority`、`clsx`、`tailwind-merge` 及 `@components/*` / `@lib/*` 别名。
- 新增 `src/components/ui/*`（`Button`、`Input`、`Badge`、`Kbd`、`Separator`、`Switch`、`Tabs`、`Tooltip`、`Popover`、`Dialog`、`Command`），均提供 `unstyled` 模式以无侵入兼容原有 CSS 样式表。
- 将 `ConfirmDialog`、`ShortcutsHelp`、`CommandPalette`、`SettingsDrawer`、`WorkbenchDrawer`、`FloatingToolbar`、`Sidebar`、`WebSearchSettingsSection`、`ExportPopover`、`CollabPopover` 迁移到 Radix 原语，并从 `App.tsx` 拆出顶栏、浮层、叠加层与全屏对话视图子模块。
- 在 `src/app/styles.css` 与 `src/app/styles/workbench.css` 中接入 Tailwind CSS v4 `theme`/`utilities`、将元素级重置纳入 `@layer base`，并适配 Radix `Switch` / `Tabs` DOM 结构，完整保留原有视觉样式。

## Capabilities
### New Capabilities
无。

### Modified Capabilities
- workbench-ui: 引入 Tailwind CSS v4 与 Radix UI / shadcn 无障碍原语组件并拆分工作台 UI 子模块，保持原有视觉与 8 套主题样式不变。

## Impact
涉及依赖与构建配置、`src/components/ui/*`、`src/lib/utils.ts`、`src/app/App.tsx`、`src/app/ui/*`、`src/app/styles.css`、`src/app/styles/workbench.css` 及 `src/test/setup.ts`；不涉及 `src/shared/`、`src/server/`、Agent Runtime 或工具协议变更。

## 评审补充
按 #259 验收条件补充无样式原语、独立提示、开关、嵌套关闭和主题令牌的可重复验证。
