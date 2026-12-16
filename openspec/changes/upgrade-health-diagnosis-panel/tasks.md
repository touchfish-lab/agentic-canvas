## 1. 规格与纯函数

- [x] 1.1 创建并严格校验 `upgrade-health-diagnosis-panel` OpenSpec 变更工件
- [x] 1.2 新增 `src/tools/insights/quick-fix.ts`（`resolveOverlaps`）并从 `src/tools/insights/index.ts` 导出

## 2. 诊断面板与接线

- [x] 2.1 升级 `HealthCapsule.tsx`：「详情」展开面板、健康度、逐条卡片、逐条聚光、定位 / AI 修复 / 一键错开 / 清理空白（二次确认），新能力全部为可选 props
- [x] 2.2 新增 `src/app/styles/health-panel.css`（组件内引入；收起态 `display: contents` 保持原布局，补齐浅色 / 深色与减弱动态效果）
- [x] 2.3 `App.tsx` 在 `<HealthCapsule>` 挂载处接入 `score`、`onLocateIssue`、`onResolveOverlaps`（单条用户事务 + Toast）、`onClearEmptyShapes`

## 3. 测试与验证

- [x] 3.1 新增 `src/tools/__tests__/quick-fix.test.ts`（零重叠、不移动未标记元素、不出界、空间不足整体放弃、确定性、场景框障碍）
- [x] 3.2 扩展 `src/app/ui/__tests__/HealthCapsule.test.tsx`（展开收起、逐条聚光、定位与逐条 AI、错开失败原因、清理二次确认、向后兼容、Escape 收起）
- [x] 3.3 本地非真机全量门禁通过并采集浅色 / 深色前后对照

## 评审回归

- [x] 4.1 校验最终位置、覆盖完整可用范围，修复收起焦点、清理反馈并验证逐条接线。
- [x] 4.2 固定发起清理时的候选范围，展示复核数量，验证部分失效时的实际删除数和全部失效时的失败反馈。
- [x] 4.3 用受限画板验证场景框保留间距、即使混入标记列表也不能移动或被占用。

- [x] 4.4 合入 #325、#341 的空白检测与计数，验证收起、展开、确认三种状态。
- [x] 4.5 覆盖场景归属变化和真实删除事务拒绝，失败不提前清理选区与回执。
