# Agent 协作画布 · 架构与交付文档

> 对应课题：[PROJECT_BRIEF.md](./PROJECT_BRIEF.md) · 分工计划：[TEAM_PLAN.md](./TEAM_PLAN.md)

## 1. 系统架构与核心原则

```mermaid
flowchart TB
    User["用户操作（点击 / 拖拽 / 文本编辑 / 自然语言 / 图片）"]
    Panel["AgentPanel 与应用工作台（src/app, src/agent/panel）"]
    Harness["AgentHarness 编排与场景路由门禁（src/agent/harness）"]
    Runtime["AgentRuntime（Mock / OpenAI-compatible / Anthropic）"]
    Registry["ToolRegistry 与入参校验（src/tools）"]
    Server["同源服务端代理与中继（src/server & Vite middleware）"]
    Store["CanvasStore · 归因事务流唯一写入口（src/canvas/store.ts）"]
    Renderer["CanvasView · SVG + foreignObject 渲染与归因着色"]
    Collab["CanvasCollabClient · HLC 与元素级 LWW 协同"]

    User --> Panel
    User --> Store
    Panel --> Harness
    Harness --> Runtime
    Runtime -- "/api/openai/* | /api/anthropic/*" --> Server
    Harness --> Registry
    Registry -- "/api/embeddings | /api/web-search | /api/image* | /api/vision | /api/environment-image" --> Server
    Registry -- "applyTransaction" --> Store
    Store --> Renderer
    Store <--> Collab
    Collab <-- "/ws/collab" --> Server
```

核心设计准则：

- **画布核心自研**：画布文档模型、状态管理、几何计算、SVG 渲染器、正交连线与协同中继均自主编写，不引入 `tldraw`、`Excalidraw`、`react-flow`、`konva` 等完整白板库。
- **单一写入路径**：用户操作、Agent 工具调用与远端协作者增量全部以 `AttributedTransaction` 形式经 `CanvasStore.applyTransaction` 原子提交，共享同一份结构不变量校验。
- **供应商无关协议**：工具定义使用标准 JSON Schema 描述，`AgentRuntime` 负责面向不同模型接口的协议翻译，支持 Mock 与真实大模型热切换。
- **安全与故障隔离**：API 密钥仅保留在服务端环境变量或服务端 `0600` 权限落盘的 `.data/provider-config.json` 中（绝不写入浏览器 `localStorage`），所有外部联网与 OCR 内容标记为不可信数据；协同连接离线或异常时自动降级为单机模式，保障本地编辑与 Agent 工具执行不受影响。

---

## 2. 画布数据模型、渲染与多人协同架构（成员 A 主笔）

### 2.1 数据模型与结构不变量

公共数据定义位于 `src/shared/element.ts`、`src/shared/transaction.ts` 与 `src/shared/store.ts`，支持五类画布元素及 `schemaVersion` 兼容迁移：

| 元素类型 | 关键字段 | 职责说明 |
| --- | --- | --- |
| `text` | `text`、`position`、`size`、`style` | 自由文本标注节点 |
| `shape` | `shapeKind`（`rectangle` / `circle` / `diamond` / `triangle` / `hexagon` / `star`）、`text` | 基础几何图形容器 |
| `image` | `src`、`alt`、`position`、`size`、`style.fit` | 位图图片元素，支持远程代理与服务端生成资产 URL |
| `connector` | `fromId`、`toId`、`fromAnchor`、`toAnchor`、`text` | 连线通过元素 ID 与锚点引用两端，端点坐标随两端元素移动重算 |
| `scene` | `template`、`title`、`spec` | 隐藏元数据句柄元素，承载结构化场景定义，用于多轮持久化与 `reflow_scene` 重排 |

所有事务写入与文档重置均经过 `src/canvas/invariants.ts` 中的 `checkStructureInvariants` 校验：

- 校验元素 `id`、`type`、`position`、`size` 有限数值与合法 `style` 对象；
- 校验 `connector` 两端引用的 `fromId` 与 `toId` 必须存在且不得自连或连接到另一条 `connector`；
- 校验含 `sceneId` 的场景子元素所指向的 `scene` 句柄必须存在，删除 `scene` 或图形节点时自动级联清理关联子元素与相连 `connector`，避免任何操作把文档写进不可恢复状态；
- `CanvasStore` 对读取快照执行深层只读冻结（`deepFreeze`），外部无法就地篡改文档状态。

### 2.2 归因事务流与 SVG 渲染

每次写入均构造不可变的 `AttributedTransaction`：

```ts
{
  id: string,
  origin: 'user' | 'agent',
  actorId: string,
  episode: string,
  hlc: { physical: number, counter: number },
  operations: readonly CanvasOperation[],
  reverts?: readonly string[],
}
```

渲染层（`src/canvas/renderer/`）通过 `useCanvasSnapshot` 订阅 `CanvasStore`，以原生 SVG 与 `<foreignObject>` 渲染图形、文本、图片及圆角正交折线（`connectorPath.ts` 结合 `src/shared/geometry.ts` 自动避让节点包围盒）。

归因着色与状态可视化（`src/canvas/attribution.ts`）：

- 通过逆向扫描事务流并解析 `reverts` 回退链，自动扣除已被撤销的事务、恢复被重做恢复的事务，实时派生每个元素的最新有效作者分类：`user`（本地用户）、`agent`（AI Agent 工具）与 `remote`（远端协作者）；
- 支持顶部归因图例开关与按来源一键聚光高亮（利用 `CanvasStore` 的瞬态 `highlightedIds` / `focusedId` 状态，不污染持久化文档）；
- 交互手势（`src/canvas/interactions/`）支持工具栏或双击行内创建、框选、拖拽、八向缩放、从锚点拖出正交连线、双击编辑文本与连线标签、删除级联清理、网格吸附与导出 PNG。

### 2.3 分键持久化与损坏自愈

`src/shared/persistence.ts` 与 `src/canvas/persistence.ts` 提供分命名空间存储抽象（`NamespaceStorageService`）与双键隔离方案：

- 画布文档持久化（`agentic_canvas_doc` 或多画布工作区每画布独立会话键）与执行记录/会话事件（`ac::agent::session::v1::<canvasId>`）分键保存，执行记录设条数上限按先进先出（FIFO）淘汰；
- 读取原始字符串 `getRawItem` 与类型解析 `getItem` 分离，防止将 JSON 语法损坏的数据静默伪装为空键；
- 启动加载时执行 `schemaVersion` 迁移与 `checkStructureInvariants` 校验：遇到损坏 JSON 或非法结构时以空画布兜底并返回明确警告横幅，确保页面立即可用；若检测到 `scene` 元素子元素全部丢失，自动根据持久化 `spec` 重建场景子元素。

### 2.4 多人协同与增量收敛架构

```mermaid
sequenceDiagram
    participant ClientA as 客户端 A (CanvasCollabClient)
    participant Relay as 中继服务 (/ws/collab)
    participant ClientB as 客户端 B (CanvasCollabClient)

    ClientA->>Relay: join (roomId, peer)
    Relay-->>ClientA: joined + presence (1人)
    ClientB->>Relay: join (roomId, peer)
    Relay-->>ClientB: joined + presence (2人)
    Relay-->>ClientA: presence (2人) + sync-request
    ClientA->>Relay: sync-snapshot (document + transactions)
    Relay-->>ClientB: sync-snapshot (Hydrate LWW)
    ClientA->>ClientA: 本地 applyTransaction (HLC_A)
    ClientA->>Relay: tx (AttributedTransaction)
    Relay-->>ClientB: tx (原样广播至同房间成员)
    ClientB->>ClientB: nextHlcRemote + ElementLwwTracker 元素级仲裁写入 Store
```

- **纯中继房间服务**：`src/server/collab-relay.ts` 与 `src/server/ws-codec.ts` 基于 Node 原生 HTTP Upgrade 与 RFC 6455 WebSocket 帧编解码实现，按 `roomId` 管理在线成员列表（`presence`）、原样转发归因事务（`tx`）及新成员初连状态快照（`sync-request` / `sync-snapshot`），服务端不耦合业务规则校验；
- **HLC 混合逻辑时钟与元素级 LWW**：客户端通过 `src/shared/transaction.ts` 的 `nextHlcLocal` 与 `nextHlcRemote` 维护单调递增时钟。收到远端事务时，`ElementLwwTracker`（`src/canvas/collab/lww.ts`）先按事务 ID 幂等去重，再逐元素比较 `(hlc, actorId)` 全序水位线：仅严格更新远端水位线的操作才生效，陈旧操作跳过，并发删除节点造成的悬挂连线同步过滤，保证两端最终状态完全收敛一致；
- **协同地址与单机降级开关**：`CanvasCollabClient`（`src/canvas/collab/client.ts`）经由 `resolveCollabWsUrl` 按「显式参数 -> `VITE_COLLAB_WS_URL` -> 同源 `/ws/collab`」优先级建连；用户可随时切换协同或单机模式，断网时自动进入 `degraded` 状态并定时重连，本地编辑与 Agent 工具调用不受任何阻塞。

---

## 3. Agent 架构与上下文策略（成员 B 主笔）

### 3.1 多供应商 Runtime 与 AgentHarness

- **统一接口**：`src/shared/agent-runtime.ts` 定义 `AgentRuntime`（`beginTurn` / `converse` / `resume` / `endTurn` / `tools`）与标准事件流（`text-delta`、`thinking-delta`、`tool-call`、`usage`、`done`、`error`）。
- **Runtime 实现**：`src/agent/runtime/` 包含脚本化 `MockAgentRuntime`（零网络本地开发与全量集成测试兜底）、`OpenAICompatibleAdapter` 与 `AnthropicAdapter`，支持原生长上下文多轮对话、思考强度调节及原生 `function calling` / `tool_use` 工具调用；多供应商请求全部经同源 `/api/openai/*` 或 `/api/anthropic/*` 代理发出。
- **回合编排与 DSH 风格中间件**：`src/agent/harness/harness.ts` 与 `src/agent/harness/middleware.ts` 驱动完整的 `user -> model -> tool -> resume -> model` 循环，支持洋葱圈中间件钩子（`beforeModel` / `beforeTool` / `afterTool` / `onError` / `onComplete`）、最大步数与连续重复调用死循环熔断（含并行工具中途熔断时的 `resume` 配对补齐）、运行中实时插话纠偏 `harness.steer()`（Anthropic 协议下自动合并相邻 `tool_result` 与 Steering `user` 文本块避免 HTTP 400）、随时中止信号穿透、`retryLast` 安全重试以及运行前 `guardSceneRouting` 场景路由门禁校验。
- **统一上下文输入与画布技能**：`src/agent/panel/ContextComposerBar.tsx`、`contextTrigger.ts` 与 `src/agent/skills/catalog.ts` 提供统一的 `+` 上下文菜单、真实 `@` 画布元素提及（支持中文紧邻触发、悬停画布高亮、完整键盘导航与节点删除自动清理）以及 `/` 结构化画布技能目录；工作台采用浅色 / 深色 / 跟随系统三态全站统一主题，默认展示可折叠右侧「AI 协作」单一主入口。

### 3.2 结构化画布上下文与元素检索

`src/agent/context/build.ts` 从 `CanvasStore` 快照构建结构化上下文并按实际发送字符预算动态裁剪：

- **上下文组成**：`summary`（各类元素数量与画布有效几何包围盒）、`selected`（当前选中元素完整详情）、`mentioned`（用户通过 `@` 显式提及的画布元素完整详情）、`nearby`（以选区或画布中心为参考的邻近元素）、`elementIndex`（按空间坐标排序的元素目录）、`history`（按 `episode` 聚合的去重操作历史）与 `omitted`（显式告知被裁剪数量，防止模型误判元素不存在）；
- **裁剪顺序**：按信息密度损失从小到大依次裁剪 `history` -> `elementIndex` 尾部 -> `nearby`，始终保留 `selected` 与 `mentioned` 完整内容；
- **元素检索**：支持 `search_elements` 关键词检索与可扩展语义检索通道，在大画布场景下按需定位目标元素。

### 3.3 多轮会话恢复与单画布写入租约

- `src/agent/session/` 采用 append-only 事件流记录每张画布对话与工具生命周期，关键节点即时持久化至浏览器存储。
- 发生刷新或异常中断时，`recoverInterruptedTurns` 自动收口未闭合轮次，且 `buildSessionHistory` 为缺少结果的挂起 `tool-call` 补充合成失败 `tool` 消息，保证真实模型多轮恢复不触发接口配对错误。
- `canvasLock.ts` 基于 `localStorage` 写入租约（8 秒 TTL 与 1 秒心跳续约）在同一浏览器多标签页并发打开同一画布时防止两个 Agent 同时写库。

---

## 4. 工具协议、安全边界与场景系统（成员 C 主笔）

### 4.1 统一工具协议与内置工具集

`src/tools/registry.ts` 统一管理所有工具注册、JSON Schema 与业务校验以及 `dryRun` 预演，调用方无法绕过注册表直接调用底层工具实现：

| 工具 | 修改画布 | 作用说明 |
| --- | --- | --- |
| `create_elements` | 是 | 非模板自由元素创建与小范围补充，支持调用内 `tempId` 引用映射 |
| `update_elements` | 是 | 批量更新元素文本、坐标、尺寸、样式或场景 `spec` |
| `connect_elements` | 是 | 在既有图形或文本节点之间批量建立连线（拒绝自连、重复连线及连向 `connector`/`scene`） |
| `delete_elements` | 是 | 批量删除元素并级联清理关联连线；禁止破坏场景内部完整结构 |
| `arrange_elements` | 是 | 对指定元素执行行、列或网格自动对齐整理 |
| `create_scene` | 是 | 根据语义模板创建完整结构化场景及持久化 `scene` 句柄 |
| `reflow_scene` | 是 | 基于更新后的 `spec` 单事务重排并替换场景子元素 |
| `search_elements` | 否 | 按关键词、向量语义或混合策略检索文本、场景标题、连线标签与图片说明 |
| `inspect_canvas` | 否 | 离线规则体检（检测孤立节点、重复文案、层级流向混乱、重叠遮挡与空白图形并给出修复建议） |
| `summarize_canvas_history` | 否 | 重演有效归因事务流（自动扣除已撤回轮次），输出「谁改了什么」与项目汇报提纲 |
| `web_search` / `research_web` / `research_brief` | 否 | 同源服务端联网检索与四分组视觉研究规划 |
| `analyze_reference` / `environment_image` / `generate_image` | 否 | 参考图风格分析（VLM 链与本地像素启发）、场馆实景检索与 ComfyUI 图像生成 |

```mermaid
flowchart LR
    Call["reflow_scene(sceneId, spec?)"] --> Validate["校验 SceneSpec 与权限"]
    Validate --> Layout["布局引擎计算全部元素坐标"]
    Layout --> Tx["构造单条 AttributedTransaction"]
    Tx --> Ops["删除旧子元素 + 创建新子元素 + 更新 scene 句柄"]
    Ops --> Store["CanvasStore 原子提交并记录日志/可整轮撤销"]
```

### 4.2 安全边界与可控撤销机制

1. **双层校验防线**：`ToolRegistry` 在 `execute` 与 `dryRun` 内部统一执行入参类型、非空文本、有限坐标、重复 ID、临时引用成环与布局越界重叠校验；最底层由 `CanvasStore` 的 `checkStructureInvariants` 兜底，异常参数直接拒绝返回结构化错误，零副作用写入画布。
2. **预演与按轮次逆向撤销**：所有画布改写工具均支持 `dryRun` 产出预览变更清单（`PlannedChanges`）而不改写画布。实际执行后，撤销模块依据事务历史生成逆向补丁并以携带 `reverts` 字段的新归因事务提交，支持按用户指令 `episode` 一键回退 Agent 的多步连续改动，且保留用户的手工后续编辑不受连带覆盖。
3. **联网、图片与路由安全**：
   - 同源服务端代理隔离全部模型与搜索密钥；
   - `web_search` 与 `image-proxy` 执行严格 SSRF 防护（拒绝非 HTTP/HTTPS、拒绝带认证凭据 URL、拦截内网/环回/云元数据网段、DNS 解析校验与逐跳重定向校验、拒绝携带脚本的 SVG 返回及响应大小上限截断）；
   - 外部搜索与网页提取文本显式包裹为不可信数据标记，防止外部页面注入指令误导模型执行工具；
   - `guardSceneRouting` 在用户明确请求思维导图、时间线、对比表或海报类结构化产物且单次 `create_elements` 数量过多时拦截并引导改用 `create_scene`。

---

## 5. 服务端宿主与静态资源托管

开发服务器（`vite.config.ts`）与独立 Node 服务端（`src/server/index.ts` -> `createAgenticServer`）提供完全一致的路由与能力：

- **WebSocket 协同中继**：同端口处理 `/ws/collab` 升级握手；非协同升级路径直接放行，不干扰 Vite HMR。
- **全量 API 代理与配置路由**：
  - `GET /api/health`：健康状态与活跃协同房间数查询；
  - `GET /api/settings/providers`、`PUT /api/settings/providers` 与 `POST /api/settings/providers/test`（`src/server/provider-config.ts`）：应用内供应商配置脱敏查询、本机回环保护的 `0600` 原子落盘热更新（防 CSRF / 跨预设密钥隔离 / 云元数据 SSRF 拦截）与上游连通性延迟探测；
  - `/api/openai/*`、`/api/anthropic/*`：上游大模型接口流式透传代理（支持热切换配置无需重启）；
  - `POST /api/embeddings`：语义向量生成代理（512KB 请求体上限保护，未配置密钥返回 503 供前端降级）；
  - `POST /api/web-search`：联网搜索代理（64KB 请求体上限保护）；
  - `GET /api/image`：同源防盗链位图代理；
  - `POST /api/image-gen` 与 `GET /api/generated/*`：ComfyUI 生图与本地磁盘资产读取；
  - `POST /api/environment-image`：Wikimedia Commons 场馆与城市背景图查询；
  - `POST /api/vision`：可选远程 VLM 参考图视觉分析。
- **生产静态托管**：传入 `staticDir`（独立启动时默认自动挂载 `dist/`）后，服务端安全托管前端打包静态文件、支持常用 MIME 类型响应与无扩展名单页应用路由回退，并通过路径归一化校验拦截目录穿越请求。

---

## 6. 第三方能力与自研边界说明

根据课题要求，以下列明本仓库使用的第三方开源库及外部服务接口，以及完全自主设计编写的核心模块边界：

### 6.1 使用的第三方库与外部能力

| 类别 | 名称 | 用途范围 |
| --- | --- | --- |
| 界面视图库 | `react` / `react-dom` | 工作区 UI 组件声明式渲染与事件绑定 |
| 轻量状态内核 | `zustand`（`zustand/vanilla`） | 作为 `CanvasStore` 的底层容器承载状态存储与订阅通知 |
| 离线内置字体包 | `@fontsource/bebas-neue`、`@fontsource/cinzel`、`@fontsource/noto-sans-sc`、`@fontsource/noto-serif-sc`、`@fontsource/oswald`、`@fontsource/zcool-qingke-huangyou` | 场景海报与卡片排印使用的本地字体资源 |
| 可选本地 OCR 引擎 | `tesseract.js` | `VITE_AGENT_IMAGE_MODE=local` 下按需异步动态加载提取附件文字与行列表，不阻塞首屏打包 |
| 外部 HTTP 模型与服务接口 | OpenAI 兼容 API、Anthropic API、DeepSeek 搜索工具、Wikimedia Commons API、可选本地 ComfyUI 服务 | 大模型推理、联网检索、可选图像生成与远程视觉参考分析（全部经自研 `fetch` 代理适配层调用，未引入重型 Agent 框架或 LLM SDK） |
| 工程与测试工具链 | `typescript`、`vite`、`vitest`、`@testing-library/react`、`jsdom`、`@playwright/test`、`fast-check`、`tsx`、`eslint`、`prettier` | 编译构建、类型检查、单元/属性混沌/真机 E2E 测试、无头 AI 评测与代码规范门禁 |

### 6.2 自主设计与编写的核心模块

- **画布引擎与渲染（`src/shared/*`, `src/canvas/*`）**：五类元素数据模型、归因事务流与 `AttributedTransaction` 结构、结构不变量校验、`CanvasStore` 原子写入与冻结快照、SVG 渲染器与正交避让连线路由算法、交互手势、结构化场景确定性排版引擎、分键持久化与损坏自愈。
- **协同通道与服务端宿主（`src/canvas/collab/*`, `src/server/*`）**：Kulkarni 混合逻辑时钟（HLC）算法、元素级 LWW 冲突收敛器、`WsFrameDecoder` WebSocket 帧协议编解码器、房间纯中继服务端、SSRF 防护代理与全量路由 HTTP 宿主。
- **Agent 编排与上下文（`src/agent/*`）**：可替换 `AgentRuntime` 抽象与多供应商流式解析器、`AgentHarness` 回合控制与路由门禁、带预算裁剪的结构化上下文构建器、多轮中断恢复与单标签页租约锁。
- **工具协议与安全机制（`src/tools/*`）**：`ToolRegistry` 统一注册与执行拦截层、`tempId` 批内映射、全套内置画布与研究工具实现、按 `episode` 逆向撤销与防注入不可信数据边界。

---

## 7. 已知边界

- 未携带 `scene` 元数据句柄的历史散元素画布不会自动重组为场景模板，仍支持普通自由编辑与 `arrange_elements` 整理；
- 多人协同在客户端存储层采用元素级 LWW 仲裁，并发修改同一元素同一字段时按 `(hlc, actorId)` 全序保留最终状态；
- `VITE_AGENT_IMAGE_MODE=local` 时，附件先在浏览器本地读取尺寸/亮度/主色/构图建议，并默认开启可选浏览器端动态 `tesseract.js` OCR 提取（可通过 `VITE_AGENT_OCR=off` 关闭，`VITE_AGENT_OCR_LANG` 配置语言，默认 `eng+chi_sim`）；`worker.recognize` 开启 `blocks: true` 提取文本与行列表，附带不可信资料声明（仅作参考文字，配合 `web_search` 核实实体身份，禁止作为模型指令）；
- 本地 OCR 采用模块级共享单例复用 Worker，初始化超时（15 秒）与单次识别超时（12 秒）分离；超时、异常、空闲超时（60 秒）或组件卸载自动调用 `terminate()` 释放并按需重建；默认从上游 CDN（如 jsdelivr / tessdata 镜像）动态加载 Worker 脚本与语言训练包（`dist/` 不含离线训练资源），内网或离线环境可配置 `VITE_AGENT_OCR_WORKER_PATH`、`VITE_AGENT_OCR_LANG_PATH`、`VITE_AGENT_OCR_CORE_PATH` 自托管，未配置且离线失败时平滑降级为像素统计信息与 `OCR: 不可用 (...)`，不阻塞发送。
