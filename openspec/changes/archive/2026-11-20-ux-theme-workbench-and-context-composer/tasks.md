# 任务清单：ux-theme-workbench-and-context-composer

> 关联 Issue：#120 · 负责人：`SummerOneTwo`

## 1. OpenSpec 规格与三态主题内核

- [x] 1.1 创建 `ux-theme-workbench-and-context-composer` OpenSpec 工件并通过严格校验
- [x] 1.2 扩展 `modelConfigPreference.ts` 与 `workspaceTheme.ts` 支持 `system | light | dark` 三态及 `prefers-color-scheme` 监听，落地页与工作台统一挂载主题并优化深色炭灰/柔和画纸样式
- [x] 1.3 重构 `SettingsDrawer.tsx` 外观区块为清晰三态分段选择，移除重复的「深色工作台」开关

## 2. 工作台减法与响应式打磨

- [x] 2.1 移除画布底部冗余 `<CanvasComposer>`，将右侧协作舱默认聚焦 `AI 协作` 并支持一键收起/展开
- [x] 2.2 精简顶栏与左侧导航冗余入口，优化 `<FloatingToolbar>` 在 1024px 窄视口下的无裁切展示

## 3. 统一 `+ Add Context`、真实 `@ 提及` 与 `/` 画布技能

- [x] 3.1 新增 `src/agent/skills/catalog.ts` 画布技能目录，并扩展 `src/agent/context/` 支持 `mentionedIds` 非裁剪上下文注入
- [x] 3.2 新增 `src/agent/panel/ContextComposerBar.tsx`，重构 `LandingHero.tsx` 与 `AgentPanel.tsx` 接入 `+` 菜单、`@` 实时搜索与画布悬停高亮、`/` 技能选择器及 `.json`/`.repro.json` 导入

## 4. 测试更新与全量门禁验收

- [x] 4.1 新增三态主题、Skills 目录、`mentionedIds` 上下文与 `+ / @ / /` 交互单测，同步更新既有工作台测试与 Playwright E2E
- [x] 4.2 通过 `lint`、`format:check`、`typecheck`、`npm test`、`eval:mock`、`test:matrix`、`test:e2e` 与 `openspec validate --all --strict`，确认 `src/shared/` 零改动并提交 PR
