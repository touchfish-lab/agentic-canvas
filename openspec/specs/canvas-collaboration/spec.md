# canvas-collaboration Specification

## Purpose

多人协同的传输与收敛边界。本规格约束 `/ws/collab` 纯中继服务的房间、在线状态与事务转发语义(服务端不耦合画布业务、不改写事务),以及客户端的 HLC 时钟推进、元素级 `(HLC, actorId)` Last-Write-Wins 收敛与单机降级行为。目标是协同可选、单机可用:链路不通时本地编辑与 Agent 链路不得受阻。

> 来源:`a-canvas-polish-and-collab` 的规格增量已并入本文件。

## Requirements

### Requirement: 纯中继协同房间与在线状态同步

协同服务端必须（MUST）按房间（`roomId`）管理连接、维护并广播房间在线成员列表（`presence`）、向同房间其余客户端原样转发归因事务与初连同步消息，且不得（MUST NOT）在服务端耦合画布业务逻辑或修改事务内容。

#### Scenario: 双端加入同一房间并转发事务

- **WHEN** 两个客户端加入同一 `roomId`，其中一端提交本地归因事务
- **THEN** 两端均收到包含双方成员信息的在线列表，另一端实时收到并应用该归因事务

### Requirement: 元素级 LWW 冲突收敛与单机降级开关

协同客户端在接收远端事务时必须（MUST）调用 `nextHlcRemote` 推进本地逻辑时钟，并按 `(HLC, actorId)` 全序比较执行元素级 Last-Write-Wins（LWW）仲裁；工作区必须（MUST）提供「协同 / 单机」切换开关，在单机模式或连接中断降级时本地画布编辑与 Agent 链路必须（MUST）完全正常可用。

#### Scenario: 并发修改同一元素按 LWW 收敛一致

- **WHEN** 两个客户端并发修改同一元素且携带不同 `(HLC, actorId)`
- **THEN** 全序较大一方的修改胜出，全序较小一方的陈旧操作不会覆盖新状态，两端最终文档一致

#### Scenario: 协同连接断开自动降级单机可用

- **WHEN** 协同通道无法连接或中途断开，或用户主动切换至单机模式
- **THEN** 界面清晰展示当前离线/单机状态，本地画布的创建、编辑、撤销与 Agent 工具改写均不受阻塞
