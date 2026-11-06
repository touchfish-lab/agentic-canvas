# M2 P0 Tools:任务清单

> 前置：#37 已接入 `update_elements` / `delete_elements` 与过渡撤销。本 change 冻结契约；事务级撤销作为后续实施项。

## 1. update/delete 契约

- [x] 1.1 (C) 冻结 `update_elements` schema、批量原子性、归因事务、style 合并语义
- [x] 1.2 (C) 冻结 `delete_elements` schema、级联删除与 dryRun 级联连线一致性
- [x] 1.3 (C) 确认工具仅经 `ToolRegistryFacade.list/execute/dryRun` 触达
- [x] 1.4 (C) 确认 `ToolExecutionContext` / `ToolStorePort` 与 harness 兼容

## 2. 撤销契约

- [x] 2.1 (C) 记录当前快照栈 + `keepTransactions` 的过渡实现
- [x] 2.2 (C/A) 记录 M0「撤销作为事务提交」与当前实现的口径差
- [ ] 2.3 (C) 将 undo 改为提交逆向归因事务（后续实现）
- [ ] 2.4 (C) 事务级 undo 完成后移除 context `liveIds` 临时过滤

## 3. 验收

- [ ] 3.1 (C) `update_elements` / `delete_elements` 执行、dryRun、级联删除测试
- [ ] 3.2 (A/C) 与 `m2-agent-harness` 6.4 对照确认
- [ ] 3.3 (C) 撤销/重做回归与输入框焦点守卫
