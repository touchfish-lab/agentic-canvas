## Why

仓库内存在两份互相独立的结构体检实现：`src/tools/insights/rule-engine.ts`（`inspectCanvasDocument` 供 `inspect_canvas` 工具调用，包含五类规则）与 `src/tools/insights/diagnostics.ts`（`analyzeCanvasHealth` 供工作台顶栏体检弹层调用，缺少 `hierarchy-disorder` 检测）。同时 `inspectCanvasDocument` 中的 `duplicate-content` 与 `hierarchy-disorder` 尚未对 `sceneId` 受控模板子元素与连线执行过滤，导致 `comparison-table` 多列同值单元格等场景存在误报风险，且缺少针对顶栏组 4 体检交互闭环的集成测试。

## What Changes

- 将 `src/tools/insights/rule-engine.ts` 中的 `isolated-node`、`overlapping-elements`、`hierarchy-disorder`、`duplicate-content`、`unnamed-shape` 全部限定在 `sceneId === undefined` 的顶层自由元素与自由连线作用域，排除 `comparison-table`、`timeline`、`editorial-poster` 等受控场景模板内部元素与连线；
- 重构 `src/tools/insights/diagnostics.ts` 中的 `analyzeCanvasHealth` 直接委托单源 `inspectCanvasDocument`，同步支持 `hierarchy-disorder` 检测并统一五类体检规则输出，并在 `src/tools/insights/index.ts` 与 `src/tools/index.ts` 集中导出；
- 更新 `docs/TOOLS-AND-SAFETY.md` 补充单源规则引擎架构关系，新增受控表格隔离单元测试、层级流向同步测试及工作台 `<App />` 组 4「发现问题 -> 定位高亮 -> 交由 AI 修复」交互集成测试。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `canvas-rule-engine`: 补充 `duplicate-content` 与 `hierarchy-disorder` 对带 `sceneId` 受控场景子元素与连线的隔离约束，确保表格类场景同值单元格零误报；
- `canvas-insights`: 统一工作台 `analyzeCanvasHealth` 复用 `inspectCanvasDocument` 单源规则引擎，将五类结构检测（含 `hierarchy-disorder`）纳入顶栏体检弹层与一键 AI 修复闭环。

## Impact

- 修改模块：`src/tools/insights/`、`src/tools/index.ts`、`src/tools/__tests__/`、`docs/TOOLS-AND-SAFETY.md`；
- 对外兼容性：`analyzeCanvasHealth` 返回结构保持向后兼容，新增 `'hierarchy-disorder'` 问题类别；
- 非目标：保持 `src/shared/` 零修改，保持 `src/app/App.tsx`、服务端路由与组装层接口不变。
