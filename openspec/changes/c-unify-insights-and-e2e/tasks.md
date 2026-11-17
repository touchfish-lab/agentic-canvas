## 1. OpenSpec 规范变更准备

- [x] 1.1 创建 `c-unify-insights-and-e2e` 变更工件并通过 `openspec validate c-unify-insights-and-e2e --strict`

## 2. 单源规则引擎收敛与场景隔离

- [x] 2.1 更新 `src/tools/insights/rule-engine.ts`，将 `isolated-node`、`overlapping-elements`、`hierarchy-disorder`、`duplicate-content`、`unnamed-shape` 统一限定在 `sceneId === undefined` 自由元素与自由连线作用域，`hierarchy-disorder` 返回涉及节点与连线 ID
- [x] 2.2 重构 `src/tools/insights/diagnostics.ts` 直接调用 `inspectCanvasDocument` 映射全部五类前端体检结果，补齐 `hierarchy-disorder` 支持并在 `src/tools/insights/index.ts`、`src/tools/index.ts` 集中导出

## 3. 测试覆盖与交付文档

- [x] 3.1 在 `src/tools/__tests__/rule-engine.test.ts` 新增 `comparison-table` 重复文案单元格零误报用例
- [x] 3.2 在 `src/tools/__tests__/diagnostics.test.ts` 新增 `hierarchy-disorder` 双向环路与逆序连线检测用例
- [x] 3.3 新建 `src/tools/__tests__/c-insights-workbench.integration.test.tsx`，挂载 `<App />` 覆盖顶栏五类问题计数、弹层列表、定位高亮与交由 AI 修复闭环
- [x] 3.4 更新 `docs/TOOLS-AND-SAFETY.md` 补充单源规则引擎复用架构说明与 Mermaid 图，通过全量门禁验证并提交 PR（#100）
