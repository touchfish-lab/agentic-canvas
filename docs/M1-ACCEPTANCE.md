# M1 验收记录

> 分支：`main` · 提交：`cf0b705`(M1 由 PR #31 + #34 合入)
> 日期：2026-11-03(初版)· 2026-11-06(A 线在合并后 main 复核)
> 范围：`openspec/changes/m1-vertical-slice`

## 1. 完成标志

| 标志 | 状态 | 证据 |
|---|---|---|
| 画布可创建 | 通过 | 工具栏创建、双击创建、Agent 批量创建均有自动化测试 |
| 数据可序列化 / 刷新恢复 | 通过 | `src/canvas/__tests__/persistence.test.ts`、`src/app/__tests__/app.test.tsx` |
| Mock 对话可用 | 通过 | `src/agent/panel/__tests__/AgentPanel.test.tsx`、`src/app/__tests__/m1-e2e.test.tsx` |
| 首工具端到端通过 | 通过 | `src/app/__tests__/m1-e2e.test.tsx`：Mock → tool-call → registry → 真实 store → 订阅事件 → 面板记录 |
| 端到端用例进 CI | 通过 | CI workflow 的 `npm test` 会执行上述测试 |

## 2. 自动化验证

```bash
npm run lint
npm run typecheck
npm test
npm run build
npm run format:check
```

结果：

- 19→20 个测试文件（新增 `src/app/__tests__/m1-e2e.test.tsx`）
- 207 个测试通过
- lint / typecheck / build / format:check 全绿

## 3. 手工链路核验（dev 模式）

2026-11-03 在 `http://127.0.0.1:5173/` 执行：

1. 从首页进入空白画布；
2. 双击画布创建文本元素，输入「手工创建的文本」并确认；
3. 画布出现 1 个元素，`data-element-id` 数量为 1；
4. 刷新页面，元素数量仍为 1，画布自动恢复；
5. 清空 localStorage，从首页发送「画一个三层架构图」；
6. Mock Agent 创建 6 个元素，执行记录出现「已创建 6 个元素」；
7. 刷新页面，元素数量仍为 6，画布自动恢复。

结论：用户创建链路与 Agent 批量创建链路均正常，刷新恢复正常。

## 4. 三线验收

| 线 | 验收内容 | 状态 |
|---|---|---|
| A | 画布/store/渲染/用户创建/持久化 | **通过**(2026-11-06 在 main `cf0b705` 复核,见第 4.1 节) |
| B | Runtime/Mock/面板/执行记录/引用定位 | **自动化复核通过**(2026-11-18 在 `d5daadd` 基线复核,见第 4.3 节) |
| C | Registry/create_elements/校验/tempId | **通过**(2026-11-18 在 main `d5daadd` 复核,见第 4.2 节) |

> 说明：B 已在集成分支完成自动化与手工复核；A/C 的最终勾选在 PR #31 review 中完成，避免代签。

### 4.1 A 线复核记录(2026-11-06)

环境：`main` @ `cf0b705`，dev 模式真实 Chromium，每次起始清空 localStorage。`npm test` 11 文件 / 183 测试全绿。

| 项 | 结果 |
|---|---|
| 工具栏创建文本 + 矩形 + 椭圆 | 元素 3 → 刷新恢复 3 个，无 warning |
| 双击空白处 → 行内编辑器 → 输入 + Enter | 元素 1，落地坐标 307/307(含画布缩放换算)→ 刷新恢复 |
| 首页提交「画一个三层架构图」 | Mock 创建 6 个元素(4 形状 + 2 连线)，执行记录显示「已创建 6 个元素」 |
| Agent 创建后刷新 | 6 个恢复，2 条 connector 的 `fromId`/`toId` 均指向同批真实元素，无悬挂 |
| 文档键损坏(#22 路径) | 显示「本地数据已损坏, 已恢复为空画布」，页面正常渲染 |
| 会话键缺 `style`(#33 路径) | 不白屏，显示「已跳过 1 个无法恢复的画布」 |

结论：画布创建、渲染、持久化与刷新恢复均通过；A 线验收完成。

### 4.2 C 线复核记录(2026-11-18)

环境：`main` @ `d5daadd`（`szzhangkkk` × C 线复核，关联 Issue #88）。

- **注册表与唯一执行入口**：核查 `src/tools/registry.ts`、`src/tools/builtin/index.ts`，`createBuiltinToolRegistry` 仅暴露统一执行与试算入口，`execute` / `dryRun` 内置 `ajv` 结构校验（`invalid_params` + JSON Pointer）及重名拒绝、`unknown_tool` 处理。
- **`create_elements` 与 `tempId` 映射**：核查 `src/tools/builtin/create-elements.ts`，批量元素统一校验文本非空、有限坐标、正值尺寸、同批 `tmp-` 引用与禁指向连线；执行阶段由执行层分配真实 ID 并生成单条 `origin: 'agent'` 归因事务，`dryRun` 共享校验且不修改画布。
- **端到端与单测验证**：运行 `src/app/__tests__/m1-e2e.test.tsx`（Mock 脚本驱动 tool-call → `ToolRegistry.execute` → 真实 `CanvasStore` → `transaction_applied` 订阅事件 → 面板执行记录「已创建 6 个元素」断言）以及 `src/tools/__tests__/registry.test.ts`、`create-elements.test.ts`、`create-elements-canvas-store.test.ts`、`validate.test.ts`、`temp-id.test.ts` 全部通过。

结论：ToolRegistry、校验链路、`create_elements` 与端到端工具执行全部通过；C 线验收完成。

### 4.3 B 线复核记录(2026-11-18)

环境：基线 `main` @ `d5daadd`（含 PR #84 分支 `feat/b-semantic-search-and-collab-summary` 复核），运行完整 CI 门禁与自动化测试套件：

| 项 | 证据与结果 |
| --- | --- |
| Mock Runtime 脚本化回放与 tool-call/resume 链路 | `src/agent/runtime/__tests__/mock.test.ts` 全部通过 |
| 对话面板消息流、执行记录按 episode 分组、停止与失败重试 | `src/agent/panel/__tests__/AgentPanel.test.tsx`（14 用例）全部通过 |
| 组装层接线与引用定位高亮/聚焦 | `src/app/__tests__/assembly.test.ts` 全部通过 |
| Mock → tool-call → registry → 真实 CanvasStore → 面板记录端到端 | `src/app/__tests__/m1-e2e.test.tsx` 全部通过 |

结论：M1 阶段 B 线 Runtime、面板与首工具端到端自动化链路全部通过。

## 5. M2 proposal

M1 任务 7.4 已产出：

```text
openspec/changes/m2-agent-harness/
```

范围：AgentHarness、loop memory、context builder、真实 provider、DSH 适配 spike。已通过 `openspec validate m2-agent-harness`。

## 6. 非目标 / 已知缺口

- 真实模型 API（M2）；
- 画布上下文与 token 压缩（M2）；
- `update_elements` / `delete_elements` / undo / diff（后续 M2 工具 change）；
- 协同、检索、P1（M2/M3）；
- 切换画布会重置当前对话线程；画布内容保留，per-canvas memory 由 M2 解决。

## 7. 结论

M1 的**技术验收条件已具备**。截至 2026-11-18：

- M1 代码已由 PR #31(+ #34 回归修复)合入 `main`(`cf0b705`)；
- A 线验收已完成(见 4.1)，7.2 已勾选(PR #40)；
- C 线验收已完成(见 4.2)，7.1 已勾选(Issue #88 / PR #89)；
- B 线复核记录已完成(见 4.3，PR #91)；
- 三线对照验收(7.3)全部达成，`m1-vertical-slice` 进入归档。
