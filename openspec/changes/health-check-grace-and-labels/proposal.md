# Proposal: 体检对刚创建的空白图形给予创作宽限，并用可定位名称指代问题元素

## 为什么做

画布健康体检对「创作中的临时状态」没有容忍度，也没有给出能定位到元素的描述（来源：2026-12-05 产品体验巡查）：

- **刚落笔就被判定有问题。** 从模板或 AI 生成一张流程图后，手动画一个矩形、一个文本（还没来得及输入文字），顶栏立刻出现橙色角标「体检 2」，面板显示「画布健康体检 · 74 分」，建议是「发现 2 个孤立图形节点」和「2 个图形尚未填写标题说明」。
- **用 ID 指代元素。** 建议正文是「节点 el-id-06f4、el-id-8ec1 尚未与其余节点建立连线」，用户无法把它对应到画布上的哪个图形。

目标是让体检只对「已经成形」的内容下结论，并让建议用用户能定位的说法。

## 改动范围

1. **规则引擎创作宽限**（`src/tools/insights/rule-engine.ts`）：
   - `InspectCanvasOptions` 新增 `draftElementIds`，声明尚未定稿的元素；名单内的元素及其两端连着它的连线不参与任何规则检出，也不计入扣分，`counts` 与报告结构保持不变。
   - 不传该选项时判定结果与评分完全不变，`inspect_canvas` 工具与离线评测沿用原规则。
2. **建议文案可定位**（`src/tools/insights/rule-engine.ts`）：
   - 删除返回元素 ID 前 10 位的局部 `elementLabel`，统一改用 `elementDisplayName` 的 `describeElements` 与 `formatElementNameList`：有名称用「类型「名称」」，无名称用「方位的类型」，同方位无名元素以序号区分，超过 3 个折叠为「等 N 个元素」。
   - 空白图形建议补充涉及的元素名称；修复提示词保留工具引导语，「交由 AI 修复」仍可被规划器识别。
3. **工作台尚未定稿台账**（新增 `src/app/draftElementLedger.ts`，接线 `src/app/App.tsx`）：
   - 工具条创建、画布落点创建、剪贴板粘贴与克隆产生的节点先登记再提交创建事务；事务应用后推进「失焦 / 定稿」状态，切换或重置画布时清空。
   - `analyzeCanvasHealth` 透传 `draftElementIds`，顶栏体检、命令面板提示共用同一份结果。
4. **体检面板**（`src/app/App.tsx`、`src/app/styles/workbench.css`）：
   - 保留「定位高亮」「交由 AI 修复」文案与行为，「定位高亮」用主题强调色描边、加粗并提升到 12px 以示突出。
   - 新增 `data-testid`（`health-issue-locate-btn`、`health-issue-fix-btn`）与 `data-issue-kind`，便于定位。

## 非目标（Non-goals）

- 不改规则种类与 `CanvasInspectionReport` 的结构，`src/shared/` 零改动。
- 不改「交由 AI 修复」的行为。
- 不处理 Agent 回复、执行记录等其它位置出现的元素 ID（见 #150）。
- 不治理全站字号下限，只保证本次新增样式不小于 12px。
- 不改变 `inspect_canvas` 工具与离线评测的判定口径。

## 关联

- GitHub Issue: `#160`
- 增量规格：`specs/canvas-rule-engine/spec.md`、`specs/canvas-insights/spec.md`
