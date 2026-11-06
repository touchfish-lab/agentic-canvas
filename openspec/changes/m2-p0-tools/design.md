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

### 已实现：事务级撤销

`useCanvasUndo` 不再保存/重置整文档快照，而是：

```text
事务提交前后 diff
  → 生成逆向 operations（delete 新建 / create 被删 / update 恢复原值）
  → 同一 episode 合并
  → undo 提交一条 origin: user 的广播事务，reverts 指向目标事务 ID
  → redo 提交正向 operations，reverts 指向 undo 事务 ID
```

关键不变量：

- 撤销事务本身也是事务，原事务保留；
- 删除节点撤销时先恢复节点、再恢复级联连线；
- 撤销创建时先删连线、再删节点；
- 同一 episode 的 Agent 多条工具事务合并为一次撤销；
- undo/redo 仍保持 50 步上限和输入框焦点守卫；
- `buildCanvasContext` 跳过带 `reverts` 的事务，并对原事务做当前文档存在性/语义过滤（append-only 历史的安全网）；
- update history 只保留同一元素同一字段的最后一笔仍成立的 update（按事务 append 顺序，HLC 单调）；连续拖动/连续改文字会合并为最后一笔，这是有意行为；
- 不用“patch 值 == 当前值”单独判断 update 是否成立：撤销后另一笔事务改成同值时，旧 episode 也不应复活。

### 后续

执行历史的“已撤销”可视标记、协同端广播仍待后续接入；当前 `reverts` 已提供关联数据。

## 与 m2-agent-harness 的接口

- `AgentHarness` 只依赖 `executeTool` 回调，不依赖具体工具；
- `ToolExecutionContext` 的 `actorId/episode/store/tempIds` 不变；
- `ToolStorePort` 的 `apply/getDocument` 不变；
- `update_elements` / `delete_elements` 的 tool result 必须符合 `ToolExecutionResult`，可被 harness 直接 resume 给 provider。

## 非目标

- 新增 `connect_elements`（后续连接已有元素 change）；
- 自由绘制/图片工具；
- 协同/CRDT；
- 协同端撤销广播（后续接入）；
- 执行历史的“已撤销”可视标记（`reverts` 数据已具备）。
