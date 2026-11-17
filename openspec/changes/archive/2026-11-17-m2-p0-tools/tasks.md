# M2 P0 Tools:任务清单

> 前置：#37 已接入 `update_elements` / `delete_elements` 与事务级撤销。本 change 冻结工具与撤销契约。

## 1. update/delete 契约

- [x] 1.1 (C) 冻结 `update_elements` schema、批量原子性、归因事务、style 合并语义
- [x] 1.2 (C) 冻结 `delete_elements` schema、级联删除与 dryRun 级联连线一致性
- [x] 1.3 (C) 确认工具仅经 `ToolRegistryFacade.list/execute/dryRun` 触达
- [x] 1.4 (C) 确认 `ToolExecutionContext` / `ToolStorePort` 与 harness 兼容

## 2. 撤销契约

- [x] 2.1 (C) 实现事务级撤销:文档 diff → 逆向 operations
- [x] 2.2 (C/A) 记录 M0「撤销作为事务提交」与实现口径
- [x] 2.3 (C) 将 undo 改为提交逆向归因事务
- [x] 2.4 (C) context 跳过 `reverts` 事务;保留存在性/语义过滤作为 append-only 防御

## 3. 验收

- [x] 3.1 (C) `update_elements` / `delete_elements` 执行、dryRun、级联删除测试
- [x] 3.2 (A/C) 与 `m2-agent-harness` 6.4 对照确认
  - **A 侧已对照确认(2026-11-06)**：`design.md` 冻结的 `ToolRegistryFacade.list/execute/dryRun`、`ToolExecutionContext`(`actorId`/`episode`/`store`/`tempIds`)、`ToolStorePort.apply/getDocument` 与 `m2-agent-harness` 6.4 的接口约定一致。
  - 实现侧核对:`update-elements.ts` / `delete-elements.ts` 只通过 `ctx.store.apply` / `ctx.store.getDocument` 读写,未直接触碰 `CanvasStore`,与冻结契约相符。
  - **C 侧已确认(2026-11-16,issue #59,@szzhangkkk)**：6.4 签字中明确 `reverts?` 归属事务层、「不影响 `m2-p0-tools` 已冻结的三处接口」,即本条对照确认;C 侧无保留意见。
- [x] 3.3 (C) 撤销/重做回归与输入框焦点守卫
