# canvas-collaboration 规格增量

## ADDED Requirements

### Requirement: 并发级联删除收敛与降级重连双向增量同步

协同客户端的 `ElementLwwTracker` 在裁决远端事务时必须（MUST）基于元素草稿字典模拟 `scene` 子元素及关联 `connector` 的级联移除，过滤两端失效的 `connector` 创建或更新操作并保护同批合法操作不被结构不变量拒绝；客户端在收到 `sync-snapshot` 时必须（MUST）保留远端已知事务集合并在合入完成后补推本端独有增量事务，同时必须（MUST）对水合恢复的历史事务同步登记元素水位线。

#### Scenario: 并发删除节点与新增或更新连线保持双端一致

- **WHEN** 端 A 删除节点或场景并在本端级联移除关联连线，而端 B 在相近逻辑时钟并发创建或更新引用该节点的 `connector` 后经 `/ws/collab` 相互广播事务
- **THEN** 较新全序胜出，陈旧或导致悬挂引用的局部 `connector` 操作被自动过滤，同批其余有效操作保留并在 Store 正常提交，双端最终元素字典与归因视图保持一致

#### Scenario: 离线降级或单机编辑后重连房间实现双向增量同步

- **WHEN** 端 B 在 `standalone` 或断线降级期间执行本地创建或编辑，同时在线的端 A 继续编辑画布，随后端 B 重新切回 `collab` 连入同一 `roomId`
- **THEN** 端 B 合入端 A 快照事务后自动补推本端独有增量事务给端 A，双端无需人工刷新即可收敛到同一完整画布状态
