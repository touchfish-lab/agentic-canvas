## Why
#315 分层图省略坐标时没有虚影，流程角色和步骤语义也容易丢失。
## What Changes
流程提示、可选节点角色、分层流式预览和离线箭头链。
## Capabilities
### New Capabilities
- semantic-flow-generation: 语义驱动的流程图生成
## Impact
Agent、create_elements 和测试，复用 #309，不改共享存储类型。
