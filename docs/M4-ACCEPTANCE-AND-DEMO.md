# M4 阶段验收与演示彩排指南

> 依据：[PROJECT_BRIEF.md](PROJECT_BRIEF.md)、[TEAM_PLAN.md](TEAM_PLAN.md)、[AGENT-ARCHITECTURE.md](AGENT-ARCHITECTURE.md)、[TOOLS-AND-SAFETY.md](TOOLS-AND-SAFETY.md)。

## 一、课题四项核心约束核查

| 约束要求 | 当前仓库实现与依据 | 负责模块与文档 |
| --- | --- | --- |
| 1. 画布核心逻辑自研，不使用 tldraw、Excalidraw、react-flow、konva 等完整图形或白板业务库 | `CanvasDocument` 模型、Zustand 归因事务 Store、SVG 渲染器、手势框选拖拽缩放、行内文本编辑、几何计算与 WebSocket 协同中继全部自研；仅使用 React、Zustand、本地 `@fontsource/*` 字体与可选 `tesseract.js` | `src/shared/element.ts`、`src/shared/geometry.ts`、`src/canvas/`、`src/server/collab-relay.ts`、`docs/AGENT-ARCHITECTURE.md` |
| 2. 接入线上大模型 API，同时保留 `MockAgentRuntime` 用于开发与兜底测试 | 通过同源 `/api/openai/*` 与 `/api/anthropic/*` 转发 OpenAI 兼容、DeepSeek 及 Anthropic 请求；保留 `MockAgentRuntime` 支撑零网络本地演练与自动化测试；`real-provider.e2e.test.tsx` 在配置密钥后可直接执行真机联调 | `src/agent/runtime/providers/openai.ts`、`anthropic.ts`、`mock.ts`、`src/server/provider-proxy.ts` |
| 3. 抽象可替换 `AgentRuntime` 与 `Tool Calling` 协议 | `src/shared/agent-runtime.ts` 与 `src/shared/tool-protocol.ts` 冻结标准化接口；UI 面板只消费 `AgentHarness` 领域事件，不直接依赖具体供应商格式或具体工具代码 | `src/shared/agent-runtime.ts`、`src/shared/tool-protocol.ts`、`src/agent/harness/harness.ts`、`src/tools/registry.ts` |
| 4. 画布数据模型、工具协议与改写逻辑自行设计并列明第三方能力边界 | 统一采用归因事务流（`AttributedTransaction` + `HlcTimestamp`）承载读写、日志、协同与按轮次撤销；第三方开源库与外部服务均在架构文档第 6 节逐项列出 | `src/shared/transaction.ts`、`src/canvas/store.ts`、`docs/AGENT-ARCHITECTURE.md` |

## 二、P0 功能与 P1 挑战项实现及测试映射

### 2.1 P0 核心能力清单

| 类别 | 功能点 | 核心代码位置 | 自动化测试覆盖 |
| --- | --- | --- | --- |
| 画布基础能力 | 文本/图形/连线/图片/场景五类元素、`CanvasDocument` 序列化、`localStorage` 多画布会话持久化与损坏数据安全恢复 | `src/shared/element.ts`、`src/canvas/store.ts`、`src/canvas/persistence.ts`、`src/app/canvasSessions.ts` | `store.test.ts`、`persistence.test.ts`、`invariants-style.test.ts` |
| 画布交互与渲染 | SVG 渲染与选中瞬态、8 套声明式主题与底纹联动、独立炫彩展示页（`?view=showcase`）、专注无界模式（`Ctrl/Cmd+Shift+F`）、工具栏与双击新增、框选/拖拽/缩放、连线自动锚点与级联删除、SVG/PNG 导出、全局命令面板 | `src/canvas/renderer/CanvasView.tsx`、`theme.ts`、`src/canvas/interactions/`、`src/canvas/export.ts`、`src/app/themePresets.ts`、`src/app/ui/` | `renderer.test.tsx`、`interactions.test.tsx`、`canvas-polish.test.tsx`、`theme-system-and-focus-ux.test.tsx`、`e2e/specs/f2-viewport-workbench.spec.ts` |
| Agent 上下文与压缩 | 结构化摘要（`summary`、`selected`、`mentioned`、`nearby`、`elementIndex`、`history`、`omitted`）、预算裁剪与不可信外部内容隔离 | `src/agent/context/build.ts`、`pruner.ts`、`render.ts`、`tokens.ts` | `build.test.ts`、`pruner.test.ts`、`render.test.ts`、`tokens.test.ts` |
| 对话协同面板 | 右侧可折叠三标签工作台（「属性与结构」「AI 协作」「操作日志」）、统一 `+`/`@`/`/` 上下文输入、节点就地 AI 微调气泡、应用内供应商热配置抽屉、思考强度开关、元素引用点击定位高亮、中断恢复与多标签页写入租约 | `src/app/App.tsx`、`src/app/ui/SelectionToolbar.tsx`、`SettingsDrawer.tsx`、`src/agent/panel/AgentPanel.tsx`、`useAgentHarness.ts`、`src/agent/session/` | `AgentPanel.test.tsx`、`workbench-overhaul.test.tsx`、`m1-e2e.test.tsx`、`session.test.ts`、`theme-system-and-focus-ux.test.tsx` |
| 工具协议与改写 | `ToolRegistry` 唯一执行入口、`ajv` + 语义校验、`tempId` 映射、`create_elements` / `update_elements` / `delete_elements` / `connect_elements` / `arrange_elements` / `create_scene` / `reflow_scene` | `src/tools/registry.ts`、`validate.ts`、`temp-id.ts`、`src/tools/builtin/` | `registry.test.ts`、`validate.test.ts`、`create-elements.test.ts`、`update-delete.test.ts`、`connect-elements.test.ts`、`arrange-elements.test.ts` |
| 安全与撤销机制 | 执行前 `dryRun` 预览、非预览模式批量删除自动保护（`>= 3` 含级联）、运行中实时 Steering 与死循环熔断、按 `episode` 定向逆向撤回与二次确认弹窗、字段级操作日志对比、SSRF/SVG/场景路由守卫 | `src/app/useCanvasUndo.ts`、`src/canvas/auditTrail.ts`、`src/agent/harness/`、`src/agent/quality/scene-routing.ts`、`src/server/provider-config.ts`、`web-search.ts`、`image-proxy.ts` | `useCanvasUndo.test.tsx`、`auditTrail.test.ts`、`c-workflow-undo.integration.test.tsx`、`scene-routing.test.ts`、`web-search.test.ts`、`image-proxy.test.ts`、`e2e/specs/f4-f5-agent-preview-audit-undo.spec.ts` |

### 2.2 P1 高级挑战项清单

| 组别 | 挑战项 | 核心代码位置 | 自动化测试覆盖 |
| --- | --- | --- | --- |
| 组 1 · 生成与整理 | 一句话生成流程图/思维导图/海报/时间线/对比表场景、杂乱画布自动排布整理 | `src/canvas/layout/`（`productMindmap.ts`、`timeline.ts`、`comparisonTable.ts`、`editorialPoster.ts`、`productPoster.ts`）、`create-scene.ts`、`arrange-elements.ts` | `create-scene.test.ts`、`reflow-scene.test.ts`、`timeline.test.ts`、`productMindmap.test.ts`、`arrange-elements.test.ts` |
| 组 2 · 检索与切换 | 关键词与可插拔向量/混合检索、OpenAI 兼容 / Anthropic / Mock 多供应商与推理思考强度切换 | `src/agent/search/`、`src/server/embeddings.ts`、`search-elements.ts`、`src/app/modelConfigPreference.ts`、`src/agent/runtime/providers/` | `search.test.ts`、`embeddings.test.ts`、`search-elements.test.ts`、`thinking.test.ts` |
| 组 3 · 协同链路 | WebSocket 纯中继与元素级 `(HLC, actorId)` LWW 收敛、单机降级重连补齐、三方归因角标着色、「谁改了什么」解释与版本汇报文案 | `src/server/collab-relay.ts`、`src/canvas/collab/`、`src/canvas/attribution.ts`、`src/agent/context/version-summary.ts`、`summarize-history.ts` | `collab-relay.test.ts`、`collab.test.ts`、`collab-m4-regression.test.ts`、`attribution.test.ts`、`version-summary.test.ts` |
| 组 4 · 主动发现 | 画布结构健康纯规则引擎（孤立节点、重复文本、层级环路、重叠元素、空白未命名图形）与体检建议卡片联动 | `src/tools/insights/rule-engine.ts`、`diagnostics.ts`、`src/tools/builtin/inspect-canvas.ts` | `rule-engine.test.ts`、`diagnostics.test.ts` |

## 三、课题第七节六项验收标准核验

```mermaid
flowchart LR
    V1["1. 手工建图与编辑<br/>工具栏 / 双击 / 检查器"] --> V2["2. 画布感知与提问<br/>summary / selected / search"]
    V2 --> V3["3. 工具改写画布<br/>create / update / delete / connect / arrange"]
    V3 --> V4["4. 过程可见与追踪<br/>dryRun 预览 / 执行记录 / 审计日志"]
    V4 --> V5["5. 安全可控回退<br/>异常零写库 / 按轮次撤销"]
    V5 --> V6["6. 文档体系完备<br/>架构 / 上下文 / 工具 / 安全"]
```

1. **手工创建与编辑基础元素**：工具栏及画布双击新建、多选拖拽缩放、`Inspector` 双向修改与级联删除均可正常触发且刷新恢复。
2. **自然语言感知与查询画布内容**：选中部分元素发起提问或触发 `search_elements` / `inspect_canvas` 时，Agent 获取实时画布上下文并给出一致答复。
3. **工具调用完成三类以上实际改写**：支持批量创建、修改样式与文案、删除节点与连线、连接已有元素、自动排布与结构化场景重排。
4. **改写过程清晰可追踪**：执行日志实时显示工具名、参数与影响元素 chip（点击高亮聚焦）；「操作日志」时间轴展示字段级变更前后值对比；预览模式支持 `dryRun` 半透明叠加与人工确认。
5. **改动可撤销且异常状态安全**：按轮次撤销通过弹窗展示受影响数量后生成带 `reverts` 的逆向事务，保留用户手工修改不受连带覆盖；非法工具参数在 `ToolRegistry` 与 `CanvasStore` 被拦截并回传错误。
6. **说明文档齐备**：详见 [README.md](../README.md)、[AGENT-ARCHITECTURE.md](AGENT-ARCHITECTURE.md)、[TOOLS-AND-SAFETY.md](TOOLS-AND-SAFETY.md) 与 [B-SEARCH-AND-COLLAB-SUMMARY.md](B-SEARCH-AND-COLLAB-SUMMARY.md)。

## 四、演示视频三幕彩排脚本

### 录屏前环境检查

1. **接入真实大模型（两种方式任选其一，推荐应用内热配置）**：
   - **应用内配置（推荐演示亮点）**：启动后在右上角「设置抽屉 → 模型与供应商」选择预设（如 DeepSeek / OpenAI / Anthropic），填入 API Key，点击「测试连接」确认延迟与连通性，再点击「保存并启用」热生效（密钥仅服务端 `0600` 落盘，浏览器零明文）；
   - **环境变量方式**：在 `.env` 中配置 `VITE_AGENT_PROVIDER`、`VITE_AGENT_MODEL` 与服务端密钥（`OPENAI_API_KEY` 或 `ANTHROPIC_API_KEY`）。
2. 本地执行校验命令确保代码基线健康，以独立生产宿主启动验证（或运行 `npm run dev`）：
   ```bash
   npm run test:matrix   # 确认 67/67 E2E 功能追踪矩阵 100% 绑定
   npm start             # 构建前后端并启动 http://127.0.0.1:8787
   ```
3. 清理测试残留画布数据（或开启无痕浏览器窗口），分别打开两个标签页准备协同演示。

### 幕次一：Showcase 展示页开场、主题切换、一句话建图与就地 AI 微调

1. **开场与视觉呈现**：从 `/?view=showcase` 独立炫彩展示页开场，点击任意主题卡片（如 `swiss-daylight` 或 `cyanotype-blueprint`）平滑进入空白工作台，展示 8 套声明式主题切色与画布底纹实时联动；
2. **一句话建图与归因着色**：在右侧「AI 协作」标签页使用 `+` / `/` 菜单或直接输入指令生成「用户登录与鉴权三层架构流程图」；模型流式输出规划并调用工具建图（期间可演示**运行中实时 Steering** 追加一条补充要求）；画布元素呈现 AI Agent 紫色归因标识，再手工新增一个人工标注框并连线，展示人工（青绿色）与 AI（紫色）同图区分；
3. **专注无界与快捷微调**：按 `Ctrl/Cmd+Shift+F` 进入**专注无界模式（Zen Mode）**，选中一个核心节点后由底部统一指令栏的选区 Chip 与快捷微调胶囊发起局部优化指令，再退出专注无损恢复右侧面板，点击执行记录中的元素引用 chip 或使用 `@节点名` 提及验证画布聚焦高亮。

### 幕次二：杂乱画布自动整理、批量删除保护与按指令轮次定向撤回

1. **自动整理与预览**：打开预先准备或现场拖乱位置的多节点画布，要求 Agent 「帮我把杂乱卡片自动排布整齐并检查画布结构问题」；开启「执行前预览」展示 `dryRun` 半透明叠加与审批卡片；
2. **批量删除自动保护**：关闭预览模式切回自动应用，向 Agent 发送「清空全部元素」，演示系统在 `dryRun` 检测到实际删除元素 `>= 3`（含级联连线）时**自动拦截并弹出「批量删除保护」确认卡**，点击「拒绝并调整」验证画布零删库；
3. **按轮次精准撤回**：切换至「操作日志」展开本轮字段 diff（位置/文案变化）；手工微调其中一张卡片文字后再点击 AI 排布轮次的「撤回此轮」，在二次确认弹窗确认受影响数量后回退，核查 AI 轮次改动完整撤销且手工调整及后续元素状态完好保留。

### 幕次三：双人实时协同、版本总结汇报与画布主动体检执行

1. **双端联机**：在画布顶栏开启「协同模式」，复制带 `?room=...` 参数的链接并在第二个浏览器标签页打开；
2. **实时同步与三方归因**：标签页 A 修改标题或新增说明节点，标签页 B 移动连线端点，验证两端画布与在线人数毫秒级同步、协同连接状态正常，标签页 A 中标签页 B 的修改标为蓝色「协作者」徽标；
3. **版本汇报与主动体检**：向 Agent 询问「总结本轮大家分别修改了什么并生成一段项目阶段汇报文案」，随后触发顶栏画布体检徽章（或调用 `inspect_canvas`），确认检出孤立节点、重叠或重复文案问题，点击建议卡片一键驱动 `connect_elements` / `update_elements` 原位修复，并演示 SVG/PNG 导出与当前主题色保真一致，完成收官。
