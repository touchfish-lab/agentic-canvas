# Change: 三线对抗性自审缺陷加固、E2E 功能矩阵扩展与无头 AI 评测深化

## Why

PR #121（主题与 `+ / @ / /` 上下文输入）、PR #123（应用内供应商与 API Key 配置热生效）与 PR #125（DSH 风格 `AgentHarness` 中间件、护栏与实时 Steering）合入前，经三线对抗性自审发现若干高危隐患：
1. **安全与隔离风险**：`/api/settings/providers/test` 未强制 `Content-Type: application/json` 存在跨源 CSRF 外泄风险，切换预设或修改 Base URL 时可能静默复用旧供应商 API Key，`/api/web-search` 会将非 DeepSeek 密钥发往硬编码端点，缺少元数据地址 SSRF 拦截，且本地 `.data/provider-config.json` 可能污染测试与无头评测进程。
2. **协议与并发缺陷**：`AnthropicAdapter` 在 `tool_result` 后追加 `injectSteer` 会产出连续两条 `role: 'user'` 触发 HTTP 400；`delete_elements` 级联删除场景子元素或枢纽节点连线时未先做 `dryRunTool` 导致批量删除保护可被绕过；并行多工具中途熔断未补齐剩余 `tool_call` 配对；`beforeToolCall` 未锁定 `callId`。
3. **输入交互与无障碍体验**：内联 `@`/`/` 浮层无法通过 Escape/外部点击关闭、打开浮层时回车误提交原文、中文紧邻 `@` 不触发、深色工作台 `+`/`×` 对比度过低、导入 JSON 校验宽松且缺失 `schemaVersion` 导致刷新丢数据。
4. **测试与评测滞后**：新增的 PR-A/B/C 核心能力尚未登记进 `e2e/helpers/feature-matrix.ts`（32 项）、无头 AI 工作流评测集（30 题）以及 `scripts/audit-test-gaps.ts` 变异探针（5 个）。

## What Changes

- **PR-A 交互、对比度与导入加固**：补全内联浮层关闭/键盘导航/IME 防误触/中文 `@` 触发/提及节点同步清理/画布导入强校验与 toast 反馈/深浅双主题对比度与窄屏布局修复。
- **PR-B 服务端安全与热更新加固**：增加 CSRF 请求头与代理头校验、跨预设/跨源禁止复用旧 Key、SSRF 元数据拦截与响应清洗、Web Search/Vision/Embeddings 密钥隔离、推理模型连通性测试、防竞态序号与无卸载热切换 Harness。
- **PR-C Harness 协议与并发护栏加固**：修复 Anthropic 连续 `user` 合并与多 steer 合并、补齐 `delete_elements` 场景子元素级联 dryRun 与无条件前置检查、补齐并行熔断 `resume` 配对与 `callId` 锁定、`stepHadError` / `converse()` 步数修正与 `isSteer` 标记。
- **功能测试与 AI 评测深化**：Feature Matrix 扩至 36 项并补齐 Chromium E2E（含批量删除 `>= 3` 自动保护）；Golden Eval 扩至 36 题（支持 `mentionedIds` / `skillId` / Harness 护栏）并运行 `eval:mock` 与 `eval:perturb`；变异探针扩至 8 个全部击杀。

## Impact

- 涉及 `src/agent/`、`src/app/`、`src/server/`、`src/tools/builtin/delete-elements.ts`、`vite.config.ts`、`e2e/`、`evals/`、`scripts/audit-test-gaps.ts`。
- **零改动 `src/shared/`**，严格保持共享协议与类型稳定。
