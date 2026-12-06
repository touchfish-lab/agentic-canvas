# 任务清单：agent-feed-dedup-tool-result

> 关联 Issue：#163 · 负责人：`SummerOneTwo` · E2E 功能点：`F9.21`

## 1. OpenSpec 规格先行

- [x] 1.1 创建 `agent-feed-dedup-tool-result` 工件（proposal / specs / design / tasks / `.openspec.yaml`）
- [x] 1.2 `openspec validate agent-feed-dedup-tool-result --strict` 与 `validate --all --strict` 通过

## 2. 执行记录卡片默认折叠完整结果（`src/agent/panel/ExecutionLog.tsx`）

- [x] 2.1 成功结果的完整原文收进原生 `details`，入口为「查看结果」，默认收起（`exec-result` / `exec-result-toggle` / `exec-result-body`）
- [x] 2.2 卡片默认只显示工具名、状态、耗时与受影响元素标签；标签留在折叠区之前、默认可见、点击仍定位元素
- [x] 2.3 失败记录的错误行保持直接可见；没有摘要的结果在「查看结果」里显示影响元素数兜底；「入参」折叠区保留
- [x] 2.4 撤回入口（右侧协作舱「撤回本轮 AI 改动」、全屏对话视图「撤回此轮」）留在折叠区之外，折叠前后都可见可用

## 3. Agent 回复与工具结果原文去重

- [x] 3.1 新增 `src/agent/panel/toolResultEcho.ts`：结果原文提取、按 turn 归集、回复去重与流式未写完回显的纯函数
- [x] 3.2 `src/agent/panel/AgentPanel.tsx`：消息流按去重后的文本渲染 Agent 回复，无内容可显示的回复不渲染、不留空气泡
- [x] 3.3 只做渲染层判定：`src/shared/`、`useAgentHarness`、会话事件与落盘格式、Mock 回复内容零改动
- [x] 3.4 右侧协作舱、全屏对话视图与 dock 复用同一份对照，行为一致，刷新恢复后仍成立

## 4. 样式（`src/app/styles.css`）

- [x] 4.1 折叠后的结果正文保留换行、超长时内部滚动，字号 12px
- [x] 4.2 「查看结果」与「入参」共用一套折叠入口样式，字号 12px，8 套主题预设下对比度不低于 4.5:1

## 5. 测试

- [x] 5.1 新增单测 `src/agent/panel/__tests__/toolResultEcho.test.ts`（纯函数）与 `toolResultDedup.test.tsx`（消息流渲染），覆盖「相同」与「不同但包含」、默认折叠、撤回入口、三种形态一致与刷新恢复
- [x] 5.2 新增真机 E2E `e2e/specs/f9-ux-audit/issue-163-tool-result-dedup.spec.ts`（标签 `@F9.21`），并在 `e2e/helpers/feature-matrix.ts` 的 F9 区块登记 `F9.21`
- [x] 5.3 既有依赖执行记录结构的 E2E（`@F3.1`、`@F4.1` ~ `@F4.8`、`@F5.1` / `@F5.2`、`@F7` / `@F8`、`@F9.1`）通过，无需修改
- [x] 5.4 反向验证：实现还原到基线后新增单测与 E2E 失败

## 6. 全量校验

- [x] 6.1 统一门禁 `gates.sh --e2e-full --port 4204`（lint、format:check、typecheck、test、build、build:server、eval:mock、test:matrix、openspec、全量 Playwright E2E）全部 PASS
