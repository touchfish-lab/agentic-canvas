## Why

右下角静默体检胶囊（#196）只给出「检出 N 处问题」与一个「交给 AI 修复」按钮（issue #293）：

1. **问题无法逐条辨认**：悬停时 5 类问题涉及的全部节点被同时高亮，用户看不出具体是哪两个图形互相遮挡、哪条连线方向逆序，只能凭描述去画布上找。
2. **唯一修复入口依赖大模型**：重叠这类可以确定性求解的问题也只能走 AI 慢链路（10~20 秒），无 Key 或离线时无法立即处置；无法只针对某一条问题交给 AI。

## What Changes

- 胶囊新增「详情」按钮，展开为**可展开诊断面板**：顶部展示画布健康度分数，下方按问题逐条列出类别、标题、说明与涉及数量。
- **逐条聚光**：悬停某条问题只聚光该问题涉及的元素，移回面板空白处恢复聚光全部问题元素，移出胶囊清空；卸载时仍清空高亮（沿用 #196 约定）。
- **逐条处置**：每条问题提供「定位」（聚焦到视口）与「AI 修复」（只携带该条问题的元素）。
- **本地一键错开重叠**：新增纯函数 `resolveOverlaps`（`src/tools/insights/quick-fix.ts`），为被标记的重叠元素就近寻找互不重叠的安全坐标；结果作为**一条用户事务**提交，可一步撤销；任何元素找不到位置时整体放弃并在卡片内就地给出原因。
- **清理空白图形**：二次确认后以一条用户删除事务清理，可一步撤销。
- 收起态 DOM 布局、文案、`health-capsule*` testid、既有回调与抑制/签名规则完全不变；新能力全部是可选 props。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `canvas-insights`: 体检胶囊新增可展开诊断面板、逐条聚光与处置、本地一键错开重叠与清理空白图形。

## Impact

- `src/app/ui/HealthCapsule.tsx`、新增 `src/app/styles/health-panel.css`（组件内引入，不改 `main.tsx`）
- 新增 `src/tools/insights/quick-fix.ts`，`src/tools/insights/index.ts` 导出
- `src/app/App.tsx`：仅在 `<HealthCapsule>` 挂载处补传 4 个可选回调
- 测试：`src/tools/__tests__/quick-fix.test.ts`、`src/app/ui/__tests__/HealthCapsule.test.tsx`
- 不改 `src/shared/`，不改规则引擎判定口径与评分

联调范围包含合入 #325、#341 的空白检测与计数，验证收起、展开、确认三种状态。
