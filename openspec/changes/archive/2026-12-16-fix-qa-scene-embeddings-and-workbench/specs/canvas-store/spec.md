## ADDED Requirements

### Requirement: 事务删光场景子元素后自动级联清理空场景容器
当单次事务删除了某个 `scene` 的子元素且事务全部操作完成后该 `scene` 不再拥有任何子元素时，`CanvasStore.applyTransaction` SHALL 自动级联删除该空 `scene` 容器；同事务先删旧子元素再建新子元素（如 `reflow_scene`）时 SHALL 保留该 `scene`。

#### Scenario: 全选删除场景全部可见子元素
- **WHEN** 事务删除了某 `scene` 下的所有子元素且未重新创建该 `scene` 的子元素
- **THEN** 该 `scene` 容器自动从文档中移除，不再残留孤立空场景框

#### Scenario: 同事务重排场景子元素
- **WHEN** `reflow_scene` 在同一事务中先删除旧子元素再创建属于同一 `sceneId` 的新子元素
- **THEN** 该 `scene` 容器保持存在且指向新子元素
