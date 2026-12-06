# 任务清单：mock-first-run-honesty

> 关联 Issue：#149 · 负责人：`SummerOneTwo` · E2E 功能点：`F9.7`

## 1. OpenSpec 规格先行

- [x] 1.1 创建 `mock-first-run-honesty` 工件（proposal / specs / design / tasks + `.openspec.yaml`），`openspec validate mock-first-run-honesty --strict` 通过
- [x] 1.2 规格增量覆盖 issue 全部六条验收标准：未命中规则的指令说明范围与切换入口且不动画布、流程类请求标题取自主题、全部回复不含 `el-id-` 与内部说法、三个快捷项有可见变化或明确提示、起始页有一行 ≥12px 说明、`eval:mock` 36 题

## 2. 离线规划器（B 线）

- [x] 2.1 默认分支不再写入与输入无关的固定流程，改为说明离线演示支持的范围与切换入口；导出 `MOCK_DEMO_SCOPE` / `MOCK_SWITCH_HINT` 单一事实来源
- [x] 2.2 流程类请求保留三步示例流程，标题取自输入主题（`extractFlowTopic`，取不出主题回落「示例流程」），回复说明三个步骤只是占位；`FLOW_REQUEST_RE` 长词在前
- [x] 2.3 全部回复改用 `describeElements` / `formatElementNameList` 指代元素，去掉 `listElementCodeRefs` 的元素 ID 与「C 的 registry」「chip」「工具执行」等内部说法
- [x] 2.4 就地微调三个快捷项各有确定结果：精简文案截短文字、统一排版风格统一尺寸与配色、扩展关联节点如实说明需要真实模型
- [x] 2.5 抽取 `src/agent/skills/inlineQuickActions.ts` 作为快捷项 `label` / `prompt` 的单一事实来源，工具条与规划器共用
- [x] 2.6 `src/agent/skills/catalog.ts`：`composePromptWithContext` 只写元素名称、不回显 ID、不嵌套括号

## 3. 界面文案（A 线）

- [x] 3.1 `src/app/modeLabel.ts`：`describeMockLimitation`（起始页说明）与 `MOCK_INLINE_AI_HINT`（就地微调提示），复用离线规划器导出的范围常量
- [x] 3.2 `src/app/ui/LandingHero.tsx`：Mock 模式下在副标题与输入框之间给出一行 `landing-mock-note` 说明；切到真实模型后消失
- [x] 3.3 `src/app/ui/SelectionToolbar.tsx`：新增 `inlineAiHint` 属性，Mock 模式下入口悬停提示与展开面板内说明「只有固定效果」；入口文字与收纳 / 下移行为不变
- [x] 3.4 `src/app/App.tsx` + `src/app/styles.css` + `src/app/styles/themes.css`：按模式注入就地微调提示，说明行与面板说明的样式（≥12px、跟随主题）

## 4. 测试与评测

- [x] 4.1 单测 `src/agent/runtime/__tests__/mock-planner-honesty.test.ts`：未命中规则不调用工具、说明范围与切换入口；流程类请求标题取自主题；回复分支文本不含 `el-id-` 与内部说法；三个快捷项各自的返回；带 `@` 提及仍命中删除与排布分支
- [x] 4.2 单测 `src/agent/skills/__tests__/catalog-and-mentions.test.ts`：组合后的用户消息不含 `el-id-`
- [x] 4.3 jsdom 单测 `src/app/__tests__/mock-first-run-honesty.test.tsx`：起始页说明三种入口、模式切换后消失；工具条提示 Mock / 真实两条分支；工作区内未命中规则与统一排版风格可见变化
- [x] 4.4 真机 E2E：新增 `e2e/specs/f9-ux-audit/issue-149-mock-first-run-honesty.spec.ts`（标签 `@F9.7`，6 条用例：起始页说明、首次体验、非空画布、流程标题、就地微调、`@` 提及），并在 `e2e/helpers/feature-matrix.ts` 的 F9 区块登记 `F9.7`
- [x] 4.5 同步依赖旧措辞的既有单测（`mock-planner.test.ts`、`app.test.tsx`、`landing-mode.test.tsx`）与三条 `eval:mock` golden（`w2-targeted-edit.ts`、`w4-scale-memory.ts`、`w6-collab-and-safety.ts`）由元素 ID 改为元素名称
- [x] 4.6 `npm run eval:mock` 36/36 通过；`npm run test:matrix` 覆盖度 100%
- [x] 4.7 统一门禁全部通过：`lint`、`format:check`、`typecheck`、`test`、`build`、`build:server`、`eval:mock`、`test:matrix`、`openspec validate --all --strict`、全量 Playwright E2E；确认 `src/shared/` 零改动
