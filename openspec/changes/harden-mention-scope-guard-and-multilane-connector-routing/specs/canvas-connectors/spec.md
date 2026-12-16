## ADDED Requirements

### Requirement: 密集正交连线分轨

可用空间足够时，画布 MUST 为同侧汇入或发出的正交边分配独立平行通道并避让相邻标签。

#### Scenario: 六个状态间十条跃迁
- **WHEN** T4、T7、T8 共用同侧锚点且图中有双向跃迁
- **THEN** 三条线的平行主通道间隔至少 12 像素，边标签包围盒两两无交叠

#### Scenario: 给状态跃迁补标签并调整进出方向
- **WHEN** 模型调用 update_elements 同时修改已有连线的 text、fromAnchor 和 toAnchor
- **THEN** 原线的 ID 和两端节点保留，试算、写入和撤回均通过同一画布事务机制
