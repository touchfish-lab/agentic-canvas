# canvas-store 规格增量

## ADDED Requirements

### Requirement: 更新操作补丁字段白名单校验

Store 在执行 `update` 操作时必须（MUST）按目标元素的 `type` 校验补丁（`patch`）顶层字段名，仅允许公共基础字段（`id`、`type`、`position`、`size`、`style`、`sceneId`）及该元素类型合法的专属字段；携带未知字段或跨类型专属字段的 `update` 操作必须（MUST）抛出 `StoreOperationError` 并使整条事务原子回滚。

#### Scenario: 拒绝未知补丁字段注入

- **WHEN** 调用方对 `text` 元素提交包含未知字段（如 `{ unknownField: 123 }` 或 `{ fromId: 'a' }`）的 `update` 事务
- **THEN** `store.applyTransaction` 抛出 `StoreOperationError`
- **AND** 画布文档保持事务前快照不变
