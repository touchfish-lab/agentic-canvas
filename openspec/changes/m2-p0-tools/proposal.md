# Proposal

## Why

M2 已经把 `update_elements` / `delete_elements` 接入真实 Agent 与 registry，但这两个工具的契约、撤销语义和 `ToolRegistryFacade` 对接方式还没有独立 change 冻结。结果是：

- `m2-agent-harness` 的 6.4 要求「确认与 `m2-p0-tools` 的接口一致」，却没有对照物；
- 当前撤销是「快照栈 + `store.reset({ keepTransactions: true })`」，而 M0 规格要求「撤销本身作为一条事务提交」，两份口径没有正式收敛；
- 后续补连接已有元素、自由绘制、图片时，工具协议与 undo 需要同一份契约。

本 change 只冻结 C 线工具/撤销契约，并记录实现现状；不改变 M2 harness/context 的既有接口。

## What Changes

- 冻结 `update_elements` / `delete_elements` 的输入 schema、批量原子性、归因事务、dry-run 与错误语义；
- 确认工具仍只经 `ToolRegistryFacade.list/execute/dryRun` 触达，不新增绕过路径；
- 明确 `undo` 的过渡实现与目标实现：
  - 过渡：快照栈 + `CanvasStore.reset(doc, { keepTransactions: true })`；
  - 目标：撤销作为一条归因事务提交（`revertedBy` 或逆向 patch），并移除 context history 的临时存在性过滤；
- 梳理 `ToolExecutionContext` / `ToolStorePort` 与 harness 的兼容性；
- 不给 `m2-agent-harness` 增加新工具范围。

## Capabilities

### New Capabilities

- `canvas-tools`：`update_elements` / `delete_elements` 的稳定契约与 dry-run 语义。
- `canvas-undo`：用户撤销的事务语义，以及 M2 过渡实现与目标实现的边界。

### Modified Capabilities

- 无。

## Impact

- 代码：`src/tools/builtin/update-elements.ts`、`src/tools/builtin/delete-elements.ts`、`src/canvas/interactions/userTransactions.ts`、`src/app/useCanvasUndo.ts`。
- 接口：`ToolRegistryFacade`、`ToolExecutionContext`、`ToolStorePort` 保持现有形状；不新增 shared 字段。
- 测试：工具执行/dry-run/撤销/context history 一致性。
- 依赖：解除 `m2-agent-harness` 6.4 的对照物阻塞；不反向阻塞 #37 的 harness/context。
