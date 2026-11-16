# Proposal

## Why

成员 A（画布引擎与协同通道）在 M1/M2 已落地归因事务 Store、基础 SVG 渲染、单选拖拽/缩放、连线正交路由与会话刷新恢复，但对照 `docs/TEAM_PLAN.md` 的 A3/A4/A6 职责与 `docs/M0-M1-REVIEW-FINDINGS.md` 遗留审查项，当前画布在**交互完整性、视觉观感与协同能力**上仍存在四处明显缺口：

1. **多选与视口交互缺失（A4）**：空白处拖拽无法橡皮筋框选，不支持 `Shift+点击` 多选、`Ctrl/Cmd+A` 全选与多选整体批量拖拽；左上角缩放胶囊仅为只读百分比文本，缺少缩放按钮、`Ctrl/Cmd+滚轮` 缩放与 `Space+拖拽` 平移视口；顶栏「导出」「分享」按钮仍为 `disabled` 占位。
2. **连线交互与细节缺陷（A3/A4 & 审查项 5.4/5.6/5.7）**：2px 细连线缺少透明宽点击热区，难以点选；选中连线无视觉反馈且不支持双击连线编辑标签；四角缩放手柄光标全部硬编码为 `nwse-resize`（右上/左下方向反了）；拖拽缺少对齐吸附辅助线；`marker` 的 `context-stroke` 在旧版 Safari 存在兼容隐患；`ElementView` 对连线路径每帧重复计算两次；`store.ts` 的 `update` 操作未做未知补丁字段白名单拦截。
3. **归因着色尚未呈现（A3 / P1 挑战项）**：Store 事务流已完整记录每次改写的 `origin` 与 `actorId`，但渲染层与检查器尚未按「本地用户 / AI Agent / 远程协作者」提供可开关的归因着色与图例统计。
4. **协同通道与中继服务尚未落地（A6 / D15/D17/D18）**：`src/server/index.ts` 仍为空占位，缺少轻量 WebSocket 房间中继、在线列表、客户端元素级 LWW 事务同步及协同/单机降级开关。

## What Changes

- **Store 健壮性补齐（`src/canvas/store.ts`）**：为 `update` 操作增加按元素类型的补丁字段白名单校验，拒绝未知字段注入，闭合审查项 5.4。
- **画布完整交互与视觉打磨（`src/canvas/renderer/`、`src/app/`）**：
  - 空白处拖拽橡皮筋框选、`Shift+点击` 加减选、`Ctrl/Cmd+A` 全选、`Escape` 清空选择、方向键微调（`1px` / `Shift+10px`）；
  - 多选节点整体拖拽预览与单条批量归因事务提交，拖拽过程提供智能中心/边缘吸附与对齐参考线；
  - 连线 `14px` 透明宽热区、连线选中态高亮轮廓与端点标识、双击连线就地编辑标签、按连线描边色独立生成箭头 marker（消除 `context-stroke` 兼容隐患）及单次端点路径计算；
  - 修正四角缩放手柄光标（区分 `nwse-resize` 与 `nesw-resize`）与悬停微交互；
  - 可交互视口控制条（缩小 / 百分比重置 `100%` / 放大 / `适应屏幕` + `Ctrl/Cmd+滚轮` 缩放 + `Space+拖拽` 或中键平移），并激活顶栏「导出」（支持导出 SVG 与 JSON）与「协同」入口。
- **按归因着色区分操作（`src/canvas/attribution.ts` + 渲染层/检查器）**：
  - 基于事务流（正确识别 `reverts` 撤销/重做链）推导每个元素的有效最后改写归因（本地用户 `user` / `agent` / 远程用户 `remote`）；
  - 提供可持久化的「归因着色」开关、元素角标与描边着色、画布归因统计图例（支持点击按来源高亮筛选）以及右侧 `Inspector` 归因徽标。
- **协同通道与轻量 WebSocket 中继（`src/server/` + `src/canvas/collab/`）**：
  - 零第三方运行时依赖的 Node 原生 RFC 6455 WebSocket 编解码与纯中继房间服务（`src/server/ws-codec.ts`、`src/server/collab-relay.ts`），同时挂载到 `vite.config.ts` 开发/预览服务器（`/ws/collab`）与 `src/server/index.ts` 独立进程入口；
  - 客户端协同管理器与元素级 LWW 仲裁（`src/canvas/collab/`）：本地事务广播、远端事务 `nextHlcRemote` 时钟推进与 `(HLC, actorId)` 全序比较、房间初连同步、在线成员列表及「协同 / 单机」无感降级开关（D18）。

不修改 `src/shared/` 公共契约文件，不新增第三方 npm 依赖。

## Capabilities

### New Capabilities

- `canvas-interactions`：画布框选、多选批量拖拽、对齐辅助线、键盘微调、连线热区与标签编辑、视口缩放平移及导出能力契约。
- `canvas-attribution`：从归因事务流推导元素归因并区分本地用户、Agent 与远程协作者操作的视觉呈现契约。
- `canvas-collaboration`：纯中继 WebSocket 房间服务、元素级 LWW 冲突收敛与协同/单机降级开关契约。

### Modified Capabilities

- `canvas-store`：补充 `update` 操作补丁字段按元素类型白名单校验的要求。

## Impact

- 代码：`src/canvas/store.ts`、`src/canvas/attribution.ts`（新增）、`src/canvas/collab/`（新增）、`src/canvas/renderer/CanvasView.tsx`、`src/canvas/renderer/ElementView.tsx`、`src/server/ws-codec.ts`（新增）、`src/server/collab-relay.ts`（新增）、`src/server/index.ts`、`vite.config.ts`、`src/app/App.tsx`、`src/app/ui/Inspector.tsx`、`src/app/ui/SettingsDrawer.tsx`、`src/app/styles.css`。
- 接口：`CanvasViewProps` 与 `InspectorProps` 新增可选属性，完全向后兼容既有调用方与测试。
- 风险：低。单机模式仍为无服务端环境的默认运行形态，协同故障自动降级单机，不影响 P0 全链路与既有 jsdom 套件。
