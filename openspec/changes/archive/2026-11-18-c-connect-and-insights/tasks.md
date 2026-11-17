# 任务清单：连接既有元素、画布规则引擎与安全交付文档

## 1. OpenSpec 规范建档

- [x] 1.1 创建 `c-connect-and-insights` 变更工件并通过 `openspec validate`

## 2. 工具与规则引擎实现

- [x] 2.1 实现 `src/tools/builtin/connect-elements.ts`（入参校验、正交锚点推导、`dryRun` 与单事务写入）
- [x] 2.2 实现 `src/tools/insights/rule-engine.ts`、`src/tools/insights/index.ts` 与只读工具 `src/tools/builtin/inspect-canvas.ts`
- [x] 2.3 完成 `src/tools/builtin/index.ts`、`src/tools/index.ts` 与 `src/agent/context/render.ts` 注册导出接线

## 3. 测试覆盖

- [x] 3.1 编写 `src/tools/__tests__/connect-elements.test.ts` 覆盖连接、锚点、dry-run 与非法入参拒绝
- [x] 3.2 编写 `src/tools/__tests__/rule-engine.test.ts` 覆盖五类问题检出、场景零误报与 `inspect_canvas` 工具调用
- [x] 3.3 编写 `src/tools/__tests__/c-workflow-undo.integration.test.tsx` 验证混合人机协同编辑与按轮次撤销恢复

## 4. 文档交付与全量验证

- [x] 4.1 编写 `docs/TOOLS-AND-SAFETY.md` 详述工具协议、安全校验边界、事务撤销与规则引擎
- [x] 4.2 校验 `openspec validate --all` 与 `lint` / `format:check` / `typecheck` / `test` / `build` 全部通过，且 `src/shared/` 零改动
