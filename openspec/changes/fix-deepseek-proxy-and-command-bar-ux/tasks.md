## 1. 同源代理与 DeepSeek V4.1 适配

- [x] 1.1 在 `src/server/provider-proxy.ts` 转发上游前剔除 hop-by-hop 请求头并将 `accept-encoding` 规范为 `identity`，补充单测
- [x] 1.2 在 `src/agent/runtime/providers/openai.ts` 支持 DeepSeek V4.1 思考模式参数与多步 `reasoning_content` 回传，补充单测
- [x] 1.3 在 `src/server/provider-config.ts`、`src/app/providerSettings.ts`、`src/agent/context/tokens.ts` 补充 `deepseek-flash` / `deepseek-v4-pro` 快捷模型与窗口预算

## 2. 指令栏错误可见性与窄视口胶囊避让

- [x] 2.1 在 `src/agent/panel/CanvasCommandBar.tsx` 与 `src/app/styles/workbench.css` 实现抽屉关闭时的底部错误条、折叠胶囊错误提示与重试/详情入口，补充单测
- [x] 2.2 在 `src/app/styles/workbench.css` 调整抽屉展开与窄视口下 `.workbench-slot-health-capsule` 定位，避免遮挡底部指令栏

## 3. 全量验证与真机复验

- [x] 3.1 通过全量本地门禁（`lint` / `format:check` / `typecheck` / `test` / `build` / `build:server` / `eval:mock` / `test:matrix` / `openspec validate`）
- [x] 3.2 在本地浏览器中使用真实 `deepseek-flash` 端到端验证架构图生成与追问修改
