# Design: 画布交互打磨、归因着色与协同通道

## Context

成员 A 负责画布引擎与协同通道（A1~A7）。在 M1/M2 基础上，本变更一次性收口 A4 完整交互、A3 归因着色视觉、审查遗留项（5.4/5.6/5.7）以及 A6 轻量协同通道，同时严格遵守两项工程边界：
1. **零 `src/shared/` 契约改动**：`AttributedTransaction` 已具备 `origin: 'user' | 'agent'`、`actorId`、`hlc`、`reverts?` 以及 `nextHlcRemote` / `compareTransactionOrder`；`CanvasStore` 已具备批量 `selectedIds`。所有新增能力均建立在既有冻结契约之上。
2. **零外部运行时依赖新增**：协同 WebSocket 使用浏览器原生 `WebSocket` 与 Node `node:http` Upgrade + `node:crypto` 标准 RFC 6455 帧编解码实现，避免改动 `package.json` 依赖树。

## Goals / Non-Goals

**Goals:**
- 补齐白板核心高频手势：橡皮筋框选、`Shift+点击` 多选、`Ctrl/Cmd+A` 全选、多选整体拖拽、智能对齐吸附线、键盘方向键微调、连线宽热区点选与双击编辑标签。
- 提供流畅可控的画布视口变换：交互式缩放控制条（`-` / `100%` / `+` / `适应屏幕`）、`Ctrl/Cmd+滚轮` 缩放、`Space+拖拽` / 中键平移，且保证内联文本编辑器与指针命中坐标在任意缩放平移下精确对齐。
- 实现准确的归因推导与可视化：支持含撤销/重做链（`reverts`）的有效归因计算，区分本地用户、AI Agent 与远程协作者。
- 落地 D15/D17/D18 协同架构：纯中继 WebSocket 房间 + 在线列表 + 客户端元素级 LWW + 单机降级开关。

**Non-Goals:**
- 不引入 CRDT（遵循 D15）。
- 不在协同中继服务器执行业务规则或工具 schema 校验（遵循 D17，校验仅在客户端 Store 边界执行）。
- 不改动 Agent Runtime 或 Tool Registry 协议。

## Decisions

### D1 · 框选、多选拖拽与对齐吸附全部收敛在 `CanvasView`
- **做法**：在 `CanvasView` 内部维护 `marquee`（橡皮筋框选矩形）、`drag.items`（多元素起始几何快照字典）与 `guides`（智能对齐线）。点击已选中的多选节点之一按下指针时，不立即折叠选择集，使多选整体拖拽顺滑成立；若指针抬起时未发生位移且未按 `Shift`，再收敛为单选该节点。
- **批量提交**：多选移动松手时通过 `onElementsMove` 一次性构造单条含多个 `update` 操作的用户归因事务，保证一次拖拽对应一次撤销（`UndoFrame`）。

### D2 · 视口缩放与平移采用外层 `.canvas-frame` 矩阵变换
- **做法**：`.canvas-frame` 使用 `transform: translate(${pan.x}px, ${pan.y}px) scale(${effectiveScale})`。由于 `CanvasView` 基于 `svg.getBoundingClientRect()` 将屏幕像素换算回逻辑坐标（`1200×800`），且 `InlineTextEditor` 挂载在 `CanvasView` 容器内部跟随同一变换矩阵，指针命中、框选、连线拖拽与行内编辑器无需两套坐标系统即可在任意缩放与平移下零误差对齐。

### D3 · 有效归因通过逆向扫描 `reverts` 链推导
- **做法**：`deriveElementAttributions` 从事务流末尾向前扫描，维护有效被回退事务集合 `revertedIds`：若某条撤销事务自身未被后续重做事务回退，则将其 `reverts` 列表加入 `revertedIds` 并跳过该撤销事务；仅收集未被回退的有效事务，按顺序记录每个元素最后一次有效写入的 `(origin, actorId, episode, hlc)`。
- **分类规则**：
  - `origin === 'agent'` → `'agent'`（紫罗兰色系）
  - `origin === 'user' && actorId === localActorId` → `'user'`（青绿色系）
  - `origin === 'user' && actorId !== localActorId` → `'remote'`（天蓝色系）

### D4 · 纯中继 WebSocket + 客户端元素级 LWW + 单机降级开关
- **服务端（`src/server/ws-codec.ts` + `src/server/collab-relay.ts`）**：实现 RFC 6455 握手与帧解析/封装（支持文本帧、Ping/Pong、Close 与分片重组），按 `roomId`（对应 `canvasId`）维护连接集合与在线成员列表（`presence`），仅向同房间其他连接原样转发 `tx` / `sync-request` / `sync-snapshot` 消息。开发与预览模式下挂载于 Vite `httpServer` 的 `/ws/collab` 路径（严格按 pathname 分流，不干扰 Vite HMR WebSocket）；生产模式下可由 `src/server/index.ts` 独立承载。
- **客户端（`src/canvas/collab/`）**：
  - 维护每个元素的最新 `(hlc, actorId)` 水位线（`compareTransactionOrder`）。
  - 收到远端事务时先调用 `nextHlcRemote` 推进本地逻辑时钟，再按元素级 LWW 过滤陈旧 `update`/`delete` 操作：若远端事务某操作的目标元素在本地已有更新的 `(hlc, actorId)` 记录，则跳过该陈旧单元素操作，其余有效操作经 `store.applyTransaction` 原子写入并触发结构不变量校验；若结构校验不通过则安全丢弃，绝不破坏本地画布。
  - **单机降级（D18）**：默认提供显式「单机 / 协同」切换开关；未开启协同或服务端不可达时自动降级为单机本地运行，不阻塞任何本地编辑与 Agent 工具调用。
