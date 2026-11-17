# 变更提案：协同 LWW 级联收敛加固、重连双向增量同步与 M4 全量验收文档

## 背景

在多人并发协作与网络波动切换场景中，当前协同客户端仍存在三处边界缺口：

1. **并发删除节点与创建/更新连线冲突**：`ElementLwwTracker.applyRemoteTransaction` 目前仅维护元素 ID 集合并在过滤阶段只检查新创建的 `connector`。若端 A 删除了某个节点或场景（`CanvasStore` 同时级联移除关联子元素及连线），而端 B 在相近时刻向该节点并发新增或更新了 `connector`，当较新水位线或同批混合操作到达另一端时，可能触发 `CanvasStore` 结构不变量报错导致整条合法远端事务被异常捕获丢弃；
2. **降级离线编辑后重连同步补齐不对称**：当客户端在 `standalone` 模式或 `degraded` 离线期间进行了本地创作后重新连入协同房间并收到房主发送的 `sync-snapshot` 时，当前逻辑仅将远端事务并入本端，尚未把本端独有的增量事务逆向补推至房间，导致重连端与在线端数据不一致；此外从会话恢复水合的历史事务缺少在 `transient_changed` 阶段向水位线跟踪器的补录同步；
3. **真实 WebSocket 全链路回归与 M4 验收彩排材料缺失**：现有 `collab.test.ts` 主要通过内存模拟集线器测试，缺少经由真实 `node:http` + `createCollabRelayServer` + RFC 6455 帧编解码驱动的多端并发级联删除、混合人机编辑与 `reverts` 整轮撤销全端一致、降级切换双向增量收敛回归测试；同时项目收官需要一份汇总课题硬性要求、P0/P1 模块与测试映射以及演示三幕彩排步骤的验收基准文档。

## 目标与变更范围

- **核心模块**：
  - `src/canvas/collab/lww.ts`：在 `applyRemoteTransaction` 改用元素草稿字典模拟执行 `create` / `update` / `delete`（含 `scene` 子元素移除与关联 `connector` 级联移除），按元素级 `(hlc, actorId)` 全序裁决并同步过滤两端失效的 `connector` 创建或更新操作，保证保留同批有效操作且提交后更新对应水位线；
  - `src/canvas/collab/client.ts`：订阅 `transient_changed` 事件以补录水合事务水位线；处理 `sync-snapshot` 时比对远端已知事务 ID 集合，待关闭远程应用标志后向同房间补推本端独有增量事务；
- **自动化测试**：
  - `src/canvas/__tests__/collab-m4-regression.test.ts`：基于真实 HTTP Server 与 `createCollabRelayServer` 建立双端真实 WebSocket 连接，验证并发删除与连线、混合编辑与 `reverts` 整轮撤销、降级开关与重连双向补齐三类场景；
- **验收与彩排文档**：
  - `docs/M4-ACCEPTANCE-AND-DEMO.md`：整理课题核心约束核查、P0/P1 代码及测试映射表、六项验收标准核验清单与三幕演示视频彩排脚本。

## 明确不做

- 不修改 `src/shared/` 下任何公共类型定义、HLC 算法及接口文件；
- 不修改 Issue #97 认领范围内的文件（`src/server/index.ts`、`src/app/App.tsx`、`src/agent/panel/useAgentHarness.ts`、`.env.example`、`README.md`、`docs/AGENT-ARCHITECTURE.md`）。
