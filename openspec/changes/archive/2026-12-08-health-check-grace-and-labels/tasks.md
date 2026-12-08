# 任务清单：health-check-grace-and-labels

> 关联 Issue：#160 · 负责人：`SummerOneTwo`

## 1. OpenSpec 规格先行

- [x] 1.1 创建 `health-check-grace-and-labels` OpenSpec 工件（proposal / design / tasks / specs）并通过严格校验

## 2. 规则引擎：创作宽限与可定位文案

- [x] 2.1 `InspectCanvasOptions` 新增 `draftElementIds`，名单内元素及其两端连线不参与任何规则检出，`counts` 与报告结构不变
- [x] 2.2 删除局部 `elementLabel`，孤立、空白、重复、重叠、流向混乱五类建议统一改用 `describeElements` / `formatElementNameList`，不再出现元素 ID
- [x] 2.3 限制点名数量并折叠为「等 N 个元素」，重叠成对描述合并取名
- [x] 2.4 `analyzeCanvasHealth` 透传 `draftElementIds`，零问题时保持 100 分

## 3. 工作台尚未定稿台账与体检面板

- [x] 3.1 新增 `src/app/draftElementLedger.ts`：登记、失焦、定稿、填入文字、删除与撤销重做的状态推进
- [x] 3.2 `App.tsx` 接线：工具条、画布落点、粘贴与克隆先登记再提交创建事务；订阅事务应用推进台账，切换画布时清空；体检结果传入宽限名单
- [x] 3.3 体检卡片新增 `data-issue-kind` 与按钮 `data-testid`，「定位高亮」以强调样式突出（加粗、12px、主题强调色描边）

## 4. 测试

- [x] 4.1 单测 `health-check-grace-and-labels.test.ts`：宽限对五类规则生效、定稿与填写文字后恢复原规则、建议文案不含 ID
- [x] 4.2 单测 `draftElementLedger.test.ts`：失焦与定稿、自身操作与连续新建不算、填入文字、删除与重做、清空
- [x] 4.3 集成测试 `health-check-grace.test.tsx`：顶栏角标与分数随新建 / 定稿 / 输入文字 / 修复的变化，刷新后不再宽限
- [x] 4.4 真机 E2E `e2e/specs/f9-ux-audit/issue-160-health-grace-labels.spec.ts`（`@F9.18`）并在功能矩阵登记

## 5. 校验

- [x] 5.1 `evals/cases/w3-messy-autofix.ts` 中模拟「交由 AI 修复」提示词的用例同步新版建议文案，判定结果与健康分不变
- [x] 5.2 通过门禁脚本（lint、format:check、typecheck、test、build、build:server、eval:mock、test:matrix、openspec validate --all --strict、全量 Playwright E2E）
