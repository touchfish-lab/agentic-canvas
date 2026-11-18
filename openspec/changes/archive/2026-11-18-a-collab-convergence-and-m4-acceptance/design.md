# 技术设计：元素草稿级联仲裁与重连双向增量收敛

## 1. `ElementLwwTracker` 元素草稿模拟与级联收敛

`CanvasStoreImpl` 在删除 `scene` 或普通节点时会自动级联删除子元素及两端任一端点失效的 `connector`。为使远端 LWW 仲裁与本地 Store 结构不变量保持完全一致，`applyRemoteTransaction` 改用浅克隆草稿字典 `draft: Record<string, CanvasElement>` 模拟单事务内所有候选操作：

```mermaid
flowchart TD
    Tx["收到合法归因远端事务 remoteTx"] --> Hlc["推进本地 HLC 时钟并做事务幂等过滤"]
    Hlc --> Loop["逐条模拟操作写入 draft 元素字典"]
    Loop --> CreateOp["create: 校验水位后写入或转为全量 update"]
    Loop --> UpdateOp["update: 校验水位与节点存在性, 更新 draft; 连线端点缺失则跳过"]
    Loop --> DeleteOp["delete: 移除目标及其 scene 子元素与关联 connector, 记入 cascadeDeletedIds"]
    CreateOp --> PostFilter
    UpdateOp --> PostFilter
    DeleteOp --> PostFilter
    PostFilter["二次过滤 candidateOps 中引用已消失端点的 connector create/update"] --> Commit["Store 原子提交 safeOps 并更新水位线"]
```

- 同批操作内前序 `create` / `update` 连线若引用了后续操作删除的节点，二次过滤将其安全剔除并记录进 `skippedElementIds`，避免整条有效删除事务因局部悬挂引用在 Store 侧触发异常丢弃；
- 提交生效后，除直接操作涉及的元素外，一并为级联移除的 `scene` 子元素与 `connector` 更新 `watermarks`，防止随后晚到的陈旧修改重新恢复已被级联销毁的元素。

## 2. `CanvasCollabClient` 水合同步与双向增量补推

- **水合事务补录**：当上层会话切换触发 `hydrateStoreTransactions`（抛出 `transient_changed` 事件）时，监听器扫描快照 `transactions` 并向 `lww` 补录尚未记录的事务水位线；
- **`sync-snapshot` 双向收敛**：客户端切入协同房间后收到房主的 `sync-snapshot`：
  1. 提取远端快照已知事务集合 `remoteKnownIds = new Set(incomingTxs.map(tx => tx.id))`；
  2. 在 `applyingRemote = true` 保护下按 LWW 依次应用 `incomingTxs`，空画布时按需通过 `reset` 恢复初始文档；
  3. 在 `finally` 重置 `applyingRemote = false` 后，遍历本端快照中的事务列表，对所有 `!remoteKnownIds.has(tx.id)` 且满足有效归因校验的本端独有增量事务，调用 `broadcastTransaction(tx)` 补推给房间成员，使离线单机阶段产生的新增与编辑自动并入远端各端。

```mermaid
sequenceDiagram
    participant PeerA as 房间在线端 Peer A
    participant Relay as /ws/collab 纯中继
    participant PeerB as 离线重连端 Peer B

    Note over PeerA,PeerB: 断网或 standalone 阶段双方各自提交独立事务
    PeerB->>Relay: 重新 join(roomId, peerB)
    Relay->>PeerA: sync-request(requesterActorId=peerB)
    PeerA->>Relay: sync-snapshot(document, transactions)
    Relay->>PeerB: 转发 sync-snapshot
    PeerB->>PeerB: LWW 合入 PeerA 事务, 提取仅本端持有的增量事务
    PeerB->>Relay: broadcastTransaction(localDeltaTxs)
    Relay->>PeerA: 转发 tx(localDeltaTxs)
    PeerA->>PeerA: LWW 合入增量, 双端收敛到相同终态
```
