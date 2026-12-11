# scene-editing Specification

## Purpose

定义场景内容编辑契约:用户可在场景检查器中编辑已持久化的 SceneSpec,保存时先校验、再以一条事务更新 scene 元数据并重排子元素,sceneId 保持不变。保证编辑原子可撤销、刷新后内容仍在。

## Requirements

### Requirement: 场景内容可编辑

系统必须（MUST）允许用户在场景检查器中编辑已持久化 SceneSpec，并在保存时先校验、再用一条事务更新 scene 元数据并重排子元素。

#### Scenario: 编辑时间线

- **WHEN** 用户修改标题与事件详情并点击“保存并重排”
- **THEN** update 与 reflow 在同一事务中完成，sceneId 不变，刷新后内容仍在

### Requirement: 归属元素拖出即解绑且可普通撤销

把归属节点拖出 Frame 边界松手时，画布必须（MUST）在一条用户归因事务内提交新位置与可序列化的 `sceneId` 字段墓碑，并同步更新场景句柄包围盒；该事务必须（MUST）可被普通撤销恢复归属，且必须（MUST）经协同字段级 LWW 正确同步到对端。解绑操作不得（MUST NOT）删除或重建元素、不得（MUST NOT）级联清理关联连线。

#### Scenario: 普通撤销恢复解绑归属

- **WHEN** 用户把一个节点拖出 Frame 后按 `Ctrl/Cmd+Z`
- **THEN** 该节点的 `sceneId` 恢复为原场景 ID，Frame 重新包围该节点，且不产生额外事务

#### Scenario: 协同下的解绑同步

- **WHEN** 双窗口协同中 A 窗口把一个归属节点拖出 Frame
- **THEN** B 窗口同一元素不再归属该场景，重排不会移动它，且不会影响对端其它元素

### Requirement: Frame 标题栏整框单事务平移

拖动 Frame 标题栏必须（MUST）让框内全部归属元素与场景句柄同步平移，且只产生 1 条用户归因事务；一次普通撤销必须（MUST）让整框回到原位。

#### Scenario: 整框平移的事务数与撤销

- **WHEN** 用户拖动 Frame 标题栏一段距离后松手，再按一次 `Ctrl/Cmd+Z`
- **THEN** 平移期间所有归属元素位置同步变化，事务流只新增 1 条事务，撤销后整框与手柄回到原位置
