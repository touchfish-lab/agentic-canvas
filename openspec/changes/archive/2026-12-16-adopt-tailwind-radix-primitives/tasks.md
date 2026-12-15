## 1. 框架接入与原语层
- [x] 1.1 安装 `tailwindcss`、`@tailwindcss/vite`、`radix-ui`、`class-variance-authority`、`clsx`、`tailwind-merge`，配置 Vite / TypeScript / Vitest 别名与 jsdom 垫片
- [x] 1.2 构建 `src/lib/utils.ts` 与 `src/components/ui/*` 原语（支持 `unstyled` 模式及 `TooltipProvider` 自动回退）

## 2. 组件迁移、模块拆分与样式兼容
- [x] 2.1 从 `App.tsx` 拆分 `WorkspaceTopbar`、`ExportPopover`、`CollabPopover`、`CanvasStageOverlays`、`FullscreenFeedView` 并迁移弹窗/标签/开关/按键/分隔线/命令面板至 Radix 原语
- [x] 2.2 在完整保留原有 CSS 与 8 套主题预设的前提下接入 Tailwind CSS v4 分层导入、@layer base 与 Radix Switch / Tabs 样式适配
- [x] 2.3 运行 `format:check`、`typecheck`、`eslint src e2e scripts evals`、`npm test`、`eval:mock`、`build` / `build:server`、`test:matrix` 与 `test:e2e` 验证通过

## 3. 评审回归
- [x] 3.1 直接测试无样式原语、独立 Tooltip 和 Switch
- [x] 3.2 覆盖嵌套 Escape 两条派发路径与八套主题令牌
