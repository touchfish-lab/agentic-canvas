# Agent 架构与上下文

用户说“把选中的点火改成引擎点火”时，系统需要确定目标、执行修改、核对结果并留出撤回路径。入口在 [工作台组装层](../src/app/assembly.ts)，对话和画布通过工具协议配合。

```mermaid
flowchart LR
    UI[工作台与选区] --> Panel[对话面板]
    Panel --> H[AgentHarness]
    Store[CanvasStore] --> C[快照与预算]
    C --> H
    H <--> R[Runtime]
    R <--> P[同源代理与模型]
    H --> T[ToolRegistry]
    T -->|校验后的事务| Store
    Store --> V[布局与 SVG 渲染]
    Store --> U[归因与撤回]
    T -->|执行结果| H
    H --> Q[事实核对与回执]
    Q --> Panel
    H --> S[会话事件]
```

## 1. 用户说的“这个”指什么

[界面适配层](../src/agent/panel/useAgentHarness.ts)收集消息、选区、引用及附件。[快照](../src/agent/context/snapshot.ts)从画布获取元素 ID、内容、几何、关系和选中信息。[上下文构建](../src/agent/context/build.ts)结合任务和当前对象组织模型输入。两个同名节点仍有不同 ID。选中一个节点或用 `@` 引用可以缩小目标范围。

[预算裁剪](../src/agent/context/pruner.ts)与[历史压缩](../src/agent/context/compaction.ts)处理不同问题。前者决定本轮能带哪些画布信息，后者为较早的对话保留摘要。系统提示、工具定义和输出也要占用模型窗口。大型画布不会无条件把每一段文本完整传给模型。需要找具体对象时可通过[元素检索](../src/agent/search/)补充上下文，语义或混合检索无法使用向量服务时可降级为关键词检索。

## 2. 谁决定调用工具

[Runtime](../src/agent/runtime/)把模型协议和流式响应转成统一事件。在线路径通过[服务端代理](../src/server/provider-proxy.ts)访问上游，Mock 供离线体验和自动测试。[AgentHarness](../src/agent/harness/harness.ts)驱动多步循环，将一次工具执行的结果交回模型继续处理，并记录工具失败、中断和停止原因。用户在运行中补充的指令可进入后续处理。

结构化建图时，模型提供节点、分支或任务等内容，本地[布局层](../src/canvas/layout/)计算几何和连线。流式预览只辅助观察进度，是否已写入以事务为准。用户也可随时手工编辑图中的对象。

## 3. 谁能写画布

[注册表](../src/tools/registry.ts)按工具名查定义、校验输入、调用处理器。写入通过组装层适配到 [CanvasStoreImpl](../src/canvas/store.ts)。事务记录来源、操作者、轮次和操作，并受[结构不变量](../src/canvas/invariants.ts)约束。手工编辑、Agent 和协作端更新都有可追踪的来源。渲染器订阅画布状态，模型无需直接访问 DOM。

[范围检查](../src/agent/quality/edit-scope.ts)和[改动回执](../src/agent/quality/edit-receipt.ts)将聊天正文与真实画布事实彻底解耦：聊天气泡始终实时流式保留模型原文，改动回执卡片严格基于 `CanvasStore` 同步提交的归因事务与文档差异生成；需要事前禁止改图时，可在输入控制栏切换至显式 **Ask 只读** 权限模式，从协议层物理裁剪写工具并在写路径拦截。详见[工具协议与安全边界](TOOLS-AND-SAFETY.md)。

## 4. 撤回与恢复

- [按轮撤回](../src/app/useCanvasUndo.ts)利用事务归因构建逆操作，检查后续编辑冲突。普通撤销与撤回整轮 AI 修改的范围不同。
- [会话](../src/agent/session/)按画布记录用户、工具、助手和终止事件。[中断恢复](../src/agent/session/interruption.ts)保留已执行事实。停止后仍需核对已提交的部分。
- [画布会话](../src/app/canvasSessions.ts)和[远程同步](../src/app/remotePersistence.ts)分别处理本地状态与服务端数据。[SQLite 服务](../src/server/db/persistence-service.ts)负责持久化约束。画布事务与后续网络保存存在时间差，演示时关注保存提示。
- [协作客户端](../src/canvas/collab/)和[房间中继](../src/server/collab-relay.ts)处理实时操作。跨端同步和数据库备份各有独立路径。

## 5. 自研范围与限制

- [元素模型](../src/shared/element.ts)定义文本、图形、图片、连线和场景五类元素。团队实现了画布的交互、坐标换算、SVG 渲染、连线路由、布局与[归因事务](../src/shared/transaction.ts)。前端使用 React 和 Radix 构建界面，使用 Zustand 的原生 Store 承载状态与订阅。项目没有依赖完整白板引擎。
- 本地布局用场景描述保存可重排的结构。历史散元素若缺少场景元数据，可继续自由编辑和整理，无法仅凭画面还原原始场景描述。
- 协作以元素为粒度解决并发写入。对同一元素的竞争修改按混合逻辑时钟与操作者标识决定顺序，不能保证保留两次修改中的所有字段。
- 模型协议适配、工具循环与结果核对在仓库实现。模型推理和联网搜索依赖外部服务。附件可用 Tesseract.js 提取文字，离线使用时需预先提供语言数据和 Worker 资源。[运行指南](SETUP.md)列出了代理和数据边界。

[工具协议与安全边界](TOOLS-AND-SAFETY.md) · [源码地图](README.md)
