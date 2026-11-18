# 任务清单：协同 LWW 级联收敛加固、重连双向同步与 M4 验收文档

## 1. OpenSpec 规范建档

- [x] 1.1 创建 `a-collab-convergence-and-m4-acceptance` 变更工件并运行 `openspec validate --strict` 通过

## 2. 协同 LWW 与重连增量同步实现

- [x] 2.1 加固 `src/canvas/collab/lww.ts`：使用元素草稿字典模拟 `scene` 与 `connector` 级联删除、更新级联元素水位线，并剔除失效连线创建或更新操作
- [x] 2.2 更新 `src/canvas/collab/client.ts`：监听 `transient_changed` 补录水合事务水位线，并在 `sync-snapshot` 完成后补推本端独有增量事务

## 3. 真实 WebSocket 集成测试、M4 文档与门禁验证

- [x] 3.1 新建 `src/canvas/__tests__/collab-m4-regression.test.ts`，通过真实 `node:http` + `createCollabRelayServer` 验证并发级联删除、混合人机编辑与 `reverts` 整轮撤销全端一致、降级重连双向收敛及水合水位线防御共 4 项回归用例
- [x] 3.2 新建 `docs/M4-ACCEPTANCE-AND-DEMO.md` 完成约束核查、P0/P1 代码及测试映射与三幕演示彩排脚本
- [x] 3.3 运行 `openspec validate --all --strict`、`lint`、`format:check`、`typecheck`、`test`、`build`、`build:server` 全部通过且确认 `src/shared/` 零改动
