## Why

#278 · 实测 DeepSeek V4.1 (`deepseek-flash` / `deepseek-v4-pro`) 接入前端工作台时暴露出 4 类阻塞与体验缺陷：
1. 同源代理将浏览器的 `accept-encoding: gzip, deflate, br, zstd` 透传至上游，DeepSeek CDN 返回 `content-encoding: zstd` 压缩流，但 Node `fetch`（undici）不解压 `zstd`，代理随后删掉 `content-encoding` 响应头，导致浏览器把原始二进制压缩流当作 SSE 文本解析并稳定报错「OpenAI-compatible 流在完成前中断」。
2. DeepSeek V4.1 模型的快捷预设缺失，且思考模式参数（`thinking: { type: 'enabled' }`）与多步工具调用的 `reasoning_content` 回传未覆盖 `deepseek-flash` / `deepseek-v4-*`。
3. 右侧 AI 助手抽屉收起时，底部统一指令栏在请求失败后无任何错误反馈与重试入口，错误静默丢失。
4. 抽屉展开或窄视口（约 840px）下，右下角静默体检胶囊会遮挡居中底部指令栏或折叠态「AI 指令」胶囊。

## What Changes

- 服务端代理在转发上游请求前剔除 hop-by-hop 请求头并将 `accept-encoding` 规范为 `identity`，彻底消除 `zstd` 透传错配与 SSE 压缩缓冲。
- OpenAI 兼容适配器针对 DeepSeek V4.1（`deepseek-flash` / `deepseek-v4-*`）在启用思考强度时注入 `thinking: { type: 'enabled' }` 与 `reasoning_effort`，并在多步工具调用时回传 `reasoning_content`；设置模板补充 `deepseek-flash` / `deepseek-v4-pro` 快捷模型并登记上下文窗口预算。
- 统一画布指令栏在右侧抽屉未展开时渲染最新错误提示条（含重试、打开侧边栏、关闭），折叠态胶囊同步显示失败提示，抽屉展开后避免重复告警。
- 调整体检胶囊在抽屉展开及窄视口下的停靠位置至画布右上角，避免与底部指令栏及右下角缩略图碰撞。

## Capabilities

### Modified Capabilities
- server-host: 同源 AI 代理规范上游编码与 hop-by-hop 请求头
- agent-runtime: DeepSeek V4.1 思考模式参数注入与多步 `reasoning_content` 回传
- workbench-ui: 抽屉关闭时的底部指令栏错误反馈与窄视口体检胶囊避让

## Impact

- 涉及文件：`src/server/provider-proxy.ts`、`src/server/provider-config.ts`、`src/app/providerSettings.ts`、`src/agent/runtime/providers/openai.ts`、`src/agent/context/tokens.ts`、`src/agent/panel/CanvasCommandBar.tsx`、`src/app/styles/workbench.css` 及对应单测。
- 不改动 `src/shared/` 公共类型，不影响既有默认模型与测试契约。
