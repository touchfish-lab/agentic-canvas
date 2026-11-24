# 任务清单：theme-system-showcase-and-focus-ux

> 关联 Issue：#137 · 负责人：`SummerOneTwo`

## 1. OpenSpec 规格先行

- [x] 1.1 创建 GitHub Issue `#137` 与分支 `feat/theme-system-showcase-and-focus-ux`
- [x] 1.2 创建 `theme-system-showcase-and-focus-ux` OpenSpec 工件并通过严格校验

## 2. 8 套耐看主题系统与画布渲染联动

- [x] 2.1 新增 `src/app/themePresets.ts`（4 浅 + 4 深共 8 套预设，默认 `swiss-daylight` + `linear-graphite`）
- [x] 2.2 扩展 `src/app/modelConfigPreference.ts` 支持 `lightPreset` / `darkPreset` 持久化与旧缓存兼容
- [x] 2.3 扩展 `src/canvas/renderer/`（`theme.ts`、`ElementView.tsx`、`CanvasView.tsx`）与 `src/app/templates.ts` 支持 `canvasTheme` 默认配色、底纹与线框模式联动
- [x] 2.4 新增 `src/app/styles/themes.css` 统一驱动 8 套主题样式、去除常规落地页/工作台极光噪点，并在 `src/app/main.tsx` 引入

## 3. 主题选择器、独立炫彩展示页、专注无界模式与就地 AI 气泡

- [x] 3.1 新增 `src/app/ui/ThemePickerPopover.tsx`（色卡网格与顶栏快选浮层）
- [x] 3.2 新增 `src/app/ui/ShowcaseView.tsx`（独立炫彩产品展示页），更新 `LandingHero.tsx` 与 `SettingsDrawer.tsx`（保持 `input.settings-switch` 首项兼容）
- [x] 3.3 更新 `src/app/ui/SelectionToolbar.tsx` 增加节点就地 AI 微调气泡（快捷胶囊 + 局部指令输入框）
- [x] 3.4 更新 `src/app/App.tsx` 接入主题引擎、`?view=showcase`、专注无界模式（含 `Ctrl/Cmd+Shift+F` 与无损恢复）、`SelectionToolbar` 就地微调与 `CommandPalette` 快捷指令

## 4. 测试与全量校验

- [x] 4.1 新增 `src/app/__tests__/theme-system-and-focus-ux.test.tsx` 覆盖全部核心验收场景
- [x] 4.2 通过 `openspec validate --all --strict`、`lint`、`format:check`、`typecheck`、`npm test`、`build`、`build:server`、`eval:mock`、`test:matrix` 与 `test:e2e`，确认 `src/shared/` 零改动并提 PR
