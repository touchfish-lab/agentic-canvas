## 1. PR-A 上下文输入、工作台主题对比度与导入加固
- [x] 1.1 修复 `contextTrigger.ts` 中文紧邻 `@` 触发（保留邮箱屏蔽）
- [x] 1.2 修复 `ContextComposerBar.tsx` / `AgentPanel.tsx` / `LandingHero.tsx` 内联浮层可关闭、`ArrowUp/Down/Enter/Tab` 键盘导航、IME 防误触、搜索框防表单提交、ARIA `listbox` 与悬停高亮卸载清理
- [x] 1.3 修复 `AgentPanel.tsx` / `App.tsx` 提及元素删除/改名实时同步、`mentionHolder` 跨画布/重试隔离、`busy` 期间禁用浮层与粘贴拖拽，以及右侧折叠导航状态与 `commandPaletteCommands` 依赖
- [x] 1.4 加固 `App.tsx` `handleImportCanvasFile`（强校验平面 `elements`、保留 repro 错误、补全 `schemaVersion`、过滤 `selectedIds`、先 `reset` 再切会话、同步清理 `canvasPrompts` 与非阻塞 toast）与主题持久化和 `colorScheme` 同步
- [x] 1.5 修复 `src/app/styles/workbench.css` 深色 `+`/`×` 对比度、深色落地页残留、浅色危险项颜色、深色软纸变量、窄屏工具栏与浮层裁切及移动端布局

## 2. PR-B 应用内供应商配置安全与热更新加固
- [x] 2.1 加固 `src/server/provider-config.ts` / `src/server/index.ts` / `vite.config.ts`：CSRF 请求头与代理头校验、`Content-Type: application/json` 校验、跨预设/跨源禁止复用旧 Key
- [x] 2.2 加固 `normalizeBaseURL` 与 `testConnection` SSRF 拦截（凭据/查询/元数据地址/DNS 校验/`redirect: 'error'`/16KB 截断/Key 清洗）及推理模型 `max_completion_tokens`
- [x] 2.3 修复 `getWebSearchOptions` / `getVisionOptions` / `getEmbeddingsOptions` 密钥隔离、`ProviderConfigValidationError`、随机临时文件清理、`VITE_AGENT_PROVIDER=mock` 及 `ignoreStoredProviderConfig` 测试隔离
- [x] 2.4 加固 `App.tsx` / `providerSettings.ts` / `ProviderSettingsSection.tsx`：请求序号防竞态、移除 `providerRevision` 整树卸载、同源/同预设复用提示与加载态禁用
- [x] 2.5 补充 `provider-config.test.ts` 与 `provider-settings.test.tsx` 安全与回归测试

## 3. PR-C Harness 协议兼容、级联保护与并发护栏加固
- [x] 3.1 修复 `anthropic.ts` 连续 `user` content block 合并与 `runtime.ts` 多条 steer 合并及统一 `[实时纠偏]` 前缀
- [x] 3.2 修复 `delete-elements.ts` 场景子元素与连线级联 `dryRun`、`middleware.ts` `callId` 锁定与权威 `plannedDeleteCount`、以及 `useAgentHarness.ts` 对 `delete_elements` 始终先 `dryRunTool` 与中止检查
- [x] 3.3 修复 `harness.ts` 并行多工具中途 `loop_detected` 补齐 `resume` 配对、`stepHadError` 状态、`converse()` 步数统计、`steer()` 中止/不支持校验与 `steer-dropped`、`session/types.ts` `isSteer` 标记及 `sessionView.ts` 改写同步
- [x] 3.4 补充 `middleware-steering-guards.test.ts` 与 `steering-and-delete-guard.test.tsx` 回归单测（含 Anthropic 序列化、级联删除保护、并行熔断配对）

## 4. 功能测试矩阵、无头 AI 评测与变异探针推进
- [x] 4.1 扩展 `mock-planner.ts` & `assembly.ts` 支持 `getMentionedIds` 优先定向解析与安全 `delete_elements` 指令规划
- [x] 4.2 扩展 `e2e/helpers/feature-matrix.ts`（32 -> 36 项：`F2.7`/`F4.6`/`F4.7`/`F8.5`）并补充真实 Chromium Playwright E2E（含批量删除 `>= 3` 自动保护与运行中行为验证）
- [x] 4.3 扩展 `evals/`（`types.ts` / `runner.ts` / 6 道新 Golden 用例 -> 共 36 题）覆盖 `@` 提及定向零误伤、`/` 画布技能、批量删除安全护栏与 Harness 护栏，运行 `eval:mock` 与 `eval:perturb`
- [x] 4.4 扩展 `scripts/audit-test-gaps.ts` 核心模块列表与 `M6`/`M7`/`M8` 变异探针并验证 8/8 全部击杀

## 5. 全链路门禁与纯 `gh` 交付
- [x] 5.1 运行 `lint`、`format:check`、`typecheck`、`test`、`build`、`test:matrix`、`test:e2e`、`eval:mock`、`eval:perturb`、`audit-test-gaps --mutate`、`openspec validate --all --strict` 且核验 `src/shared/` 零改动
- [x] 5.2 通过纯 `gh` 提交代码并创建关联 Issue #126 的 PR，刷新本地 8787 预览服务
