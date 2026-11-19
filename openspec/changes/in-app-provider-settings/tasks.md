# 任务清单：in-app-provider-settings

> 关联 Issue：#122 · 负责人：`SummerOneTwo`

## 1. OpenSpec 规格与服务端动态配置内核

- [x] 1.1 创建 `in-app-provider-settings` OpenSpec 工件并通过严格校验
- [x] 1.2 实现 `src/server/provider-config.ts`：预设目录、`.data/provider-config.json` 原子 `0600` 持久化、脱敏读取、loopback 写守卫、上游双协议连通性测试与动态解析代理/检索/视觉/向量选项
- [x] 1.3 将 `ProviderConfigStore` 与 `/api/settings/providers`、`/api/settings/providers/test` 接入独立 Node 服务端（`src/server/index.ts`）与 Vite 中间件（`vite.config.ts`），实现代理配置实时热生效

## 2. 前端热切换与 DeepSeek Harness 风格配置 UI

- [x] 2.1 新增 `src/app/providerSettings.ts`，封装 `/api/settings/providers` 与 `/api/settings/providers/test` 请求及动态 `RuntimeSetup` 构建
- [x] 2.2 新增 `src/app/ui/ProviderSettingsSection.tsx` 并集成至 `SettingsDrawer.tsx`，支持预设切换、Base URL、脱敏状态与显隐切换的 API Key、快捷模型胶囊、复用开关、测试连接与保存热启用
- [x] 2.3 在 `src/app/App.tsx` 与 `src/app/styles/workbench.css` 接入服务端配置首屏水合、保存后免刷新热切换与明暗双主题表单样式

## 3. 测试覆盖与全量门禁验收

- [x] 3.1 新增服务端单元测试 `src/server/__tests__/provider-config.test.ts` 与前端集成测试 `src/app/__tests__/provider-settings.test.tsx`，补充 Playwright E2E 验证设置保存热生效与零明文泄露
- [x] 3.2 通过 `lint`、`format:check`、`typecheck`、`npm test`、`eval:mock`、`test:matrix`、`test:e2e` 与 `openspec validate --all --strict`，确认 `src/shared/` 零改动并通过 `gh` 提交 PR
