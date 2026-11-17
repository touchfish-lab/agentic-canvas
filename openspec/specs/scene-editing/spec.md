# scene-editing Specification

## Purpose
TBD - created by archiving change canvas-scene-interaction. Update Purpose after archive.

## Requirements

### Requirement: 场景内容可编辑

系统必须（MUST）允许用户在场景检查器中编辑已持久化 SceneSpec，并在保存时先校验、再用一条事务更新 scene 元数据并重排子元素。

#### Scenario: 编辑时间线

- **WHEN** 用户修改标题与事件详情并点击“保存并重排”
- **THEN** update 与 reflow 在同一事务中完成，sceneId 不变，刷新后内容仍在
