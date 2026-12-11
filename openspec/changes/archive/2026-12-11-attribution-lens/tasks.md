# 任务清单（#195 attribution-lens）

## 1. 透镜默认关闭与顶栏文案

- [x] 1.1 将 `src/app/App.tsx` 的 `loadAttributionEnabled` 改为仅在存储值为 `'true'` 时开启，顶栏按钮文案与 tooltip 改为「归因透镜」
- [x] 1.2 同步导出菜单提示文案、设置抽屉与相关帮助文本，保留显式开启后跨刷新记忆

## 2. 瞬态高亮叠加层与纯派生层

- [x] 2.1 新增 `src/canvas/attributionHighlight.ts` 纯派生函数：执行记录轮次并集、协作者 actorId 集合、来源配色映射
- [x] 2.2 在 `CanvasView.tsx` 增加 `transientHighlight` prop 与 `data-layer="transient-highlight"` 叠加层，不改 Store / 归因模型 / 指针语义
- [x] 2.3 在 `src/canvas/export.ts` 清理选择器中排除瞬态高亮层，保证 SVG / PNG 导出不受悬停影响

## 3. 三类悬停来源接入

- [x] 3.1 `ExecutionLog.tsx` / `AgentPanel.tsx` 分组头接入 hover / focus 上报并支持失焦不闪烁
- [x] 3.2 `AuditTimeline.tsx` 条目接入 hover / focus 上报，卡片可键盘聚焦
- [x] 3.3 `App.tsx` 的协同浮层头像与协作者列表行接入 actorId 派生集合，抽屉 / 标签切换 / 卸载时清除高亮

## 4. 旧用例适配、新冒烟与全量门禁

- [x] 4.1 改写或删除依赖「默认染色」的既有单测 / E2E 断言，并在 PR 中逐项列出
- [x] 4.2 新增 `src/app/__tests__/attribution-lens.test.tsx` 与 `e2e/specs/attribution-lens.spec.ts`，登记 `@F2.12` 到功能追踪矩阵并同步计数
- [x] 4.3 本地全量门禁（`openspec validate --all --strict`、`lint`、`format:check`、`typecheck`、`npm test`、`build`、`build:server`、`eval:mock`、`test:matrix`）通过，全量 Playwright E2E 交由 PR CI 验证
