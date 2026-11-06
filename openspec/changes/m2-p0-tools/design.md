# M2 P0 Tools 设计：更新/删除/撤销契约

## 目标

在不重写 M2 harness 的前提下，冻结 C 线工具与撤销的接口，并明确过渡实现与目标实现的差异。

## 工具契约

### update_elements

- 输入：`{ updates: [{ elementId, position?, size?, text?, shapeKind?, style? }] }`；
- 每个 update 至少一个 patch 字段；
- elementId 必须指向当前文档中存在元素；
- 图形 `shapeKind` 只允许 `rectangle | circle | diamond | triangle | hexagon | star`；
- 连线不可改 text/shapeKind；
- `style` 与已有 style 合并，不是整体替换；
- 全部 updates 构成一条 `origin: 'agent'` 的归因事务；
- dryRun 返回 `updates` 计划，不写 store。

### delete_elements

- 输入：`{ elementIds: string[] }`；
- 全部 ID 必须存在且不重复；
- 删除节点时由 store 级联删除相关 connector；
- 全部操作构成一条归因事务；
- dryRun 的 deletes 必须与实际执行后的 affectedIds 包含同样的级联连线集合。

### 注册与校验边界

- 工具仍只经 `ToolRegistryFacade.list/execute/dryRun` 触达；
- 结构校验在 registry，语义/存在性校验在 handler；
- handler 通过 `ToolStorePort.apply/getDocument` 读写，不直接触碰 CanvasStore。

## 撤销契约

### 现状（M2 过渡）

`useCanvasUndo` 保存最近 50 个文档快照：

```text
undo → store.reset(previous, { keepTransactions: true })
redo → store.reset(next, { keepTransactions: true })
```

事务历史保留，因此 `buildCanvasContext` 必须按当前文档 `liveIds` 过滤 user history，避免模型看到被撤销的元素 ID。

### 目标（本 change 的后续任务）

把撤销本身变成一条归因事务：

- 撤销路径提交 `origin: 'user'` 的逆向 operation，而不是直接 `reset`；
- 事务记录标记 `revertedBy` / 逆向事务关联；
- context history 不再需要 `liveIds` 存在性过滤；
- undo/redo 仍保持 50 步上限和输入框焦点守卫。

在目标实现完成前，现有过滤是**有意保留的兼容层**，不是长期语义。

## 与 m2-agent-harness 的接口

- `AgentHarness` 只依赖 `executeTool` 回调，不依赖具体工具；
- `ToolExecutionContext` 的 `actorId/episode/store/tempIds` 不变；
- `ToolStorePort` 的 `apply/getDocument` 不变；
- `update_elements` / `delete_elements` 的 tool result 必须符合 `ToolExecutionResult`，可被 harness 直接 resume 给 provider。

## 非目标

- 新增 `connect_elements`（后续连接已有元素 change）；
- 自由绘制/图片工具；
- 协同/CRDT；
- 真实事务级 undo 的完整实现（本 change 只冻结契约与任务，不在 #37 内实施）。
