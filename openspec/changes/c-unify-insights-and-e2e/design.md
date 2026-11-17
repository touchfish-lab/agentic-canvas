## Context

`c-connect-and-insights` 合入后，画布结构检查存在两组入口：`ToolRegistry` 内的只读工具 `inspect_canvas`（调用 `inspectCanvasDocument`）与工作台顶栏按钮 `health-check-btn`（调用 `analyzeCanvasHealth`）。当前两处分别遍历 `document.elements` 各自维护阈值、文案与规则清单。

## Goals / Non-Goals

**Goals:**
- 收敛全仓离线结构体检算法至单源 `inspectCanvasDocument`，消除双份重复扫描逻辑；
- 确保工作台顶栏弹层补齐 `hierarchy-disorder`（连线双向互连环路与主轴逆序）检测并暴露与 `inspect_canvas` 完全一致的元素集合与建议文案；
- 让 `inspectCanvasDocument` 的全部五项规则统一遵循 `sceneId === undefined` 边界，消除 `comparison-table` 等模板重复文案误报；
- 建立直接挂载 `<App />` 验证顶栏体检徽章、问题列表、定位高亮及交由 AI 修复的自动化集成测试。

**Non-Goals:**
- 保持 `src/shared/` 公共类型冻结；
- 保持 `src/app/App.tsx` 现有 UI 渲染结构与调用方式不变（仍调用 `analyzeCanvasHealth(snapshot.document)`）。

## Decisions

### Decision 1: `analyzeCanvasHealth` 作为单源引擎适配层

`src/tools/insights/diagnostics.ts` 直接调用 `inspectCanvasDocument(document)`，通过静态映射表将 `CanvasRuleCategory` 转换为前端既有 `CanvasHealthIssue` 结构：

| `inspectCanvasDocument` 规则名 | `CanvasHealthIssue.id` | `CanvasHealthIssue.kind` |
| --- | --- | --- |
| `isolated-node` | `issue-isolated-nodes` | `isolated-node` |
| `overlapping-elements` | `issue-overlapping-nodes` | `overlapping-nodes` |
| `hierarchy-disorder` | `issue-hierarchy-disorder` | `hierarchy-disorder` |
| `duplicate-content` | `issue-duplicate-text` | `duplicate-text` |
| `unnamed-shape` | `issue-empty-shapes` | `empty-shape` |

评分计算统一取 `report.findings.length === 0 ? 100 : Math.max(20, report.score)`，兼顾既有界面兜底下限与统一扣分逻辑。

### Decision 2: `sceneId === undefined` 全规则隔离

在 `inspectCanvasDocument` 入口预先切分 `freeNodes` 与 `freeConnectors`（均要求 `sceneId === undefined`），全部五项检测函数统一消费自由集合，`detectHierarchyDisorder` 对连接双方节点亦核验 `sceneId === undefined`，返回的 `elementIds` 同时涵盖异常连线涉事节点 ID 与连线自身 ID，便于前端一键定位高亮。

## Risks / Trade-offs

- **重叠阈值收口至 30%**：统一采用 `DEFAULT_OVERLAP_RATIO_THRESHOLD = 0.3`，原先局部 35% 与 30% 的差异消除，已有测试场景重叠率高于 35% 故完全兼容。
- **单连线画布规则一致性**：自由图形少于 3 个且无连线时不触发孤立提示，当画布已有任意自由连线且存在未连线自由图形时明确给出 `isolated-node` 提示。
