# Proposal: 默认 Mock 模式的首次体验诚实化

## 为什么做

全新用户第一次使用时默认是 Mock 模式（`src/app/modePreference.ts`），即使服务端已有可用的真实供应商，也只有在应用内保存过供应商设置后才会自动切到真实模型（`src/app/App.tsx`）。也就是说大部分新用户的第一次体验完全由 Mock 决定，而这段体验目前与起始页的承诺（「用一句话描述，Agent 会通过工具在画布上创建、连接和整理元素」，`src/app/ui/LandingHero.tsx`）不符：

1. **输入什么都会得到同一个演示。** 在起始页输入「画一个电商下单流程，包含支付和发货」，进入后得到的是固定的「Mock 示例流程：用户指令 / Agent 推理 / 画布更新」，与输入内容无关（`src/agent/runtime/mock-planner.ts` 的默认分支），也没有任何说明这是演示。
2. **回复是开发口径。** Agent 的两句话是「你好,我是 Mock Agent。这次会通过真实工具链路创建一条三步流程,请看画布与「工具执行」记录。」和「已通过 C 的 registry 创建 6 个元素;执行记录里的元素 chip 可点击定位到画布。」。「C 的 registry」「chip」是团队内部说法；界面上对应的位置叫「执行记录」。周报类回复则整段是元素 ID（`listElementCodeRefs`），形如 `el-id-b10eeaa8-…` 连续十几行。
3. **就地微调的快捷项没有效果。** 选中节点 →「就地微调」→「精简文案」，Mock 命中的是「解释选中元素」分支，回复「当前选中了 1 个画布元素：- `el-id-…`（用户指令）」并附带元素 ID，节点文字没有任何变化。「扩展关联节点」「统一排版风格」同理。

目标：默认模式下的第一次体验是诚实、可读的——能做什么就说能做什么，做不到就明确告诉用户怎么切换，回复一律用元素名称而不是 ID。

## 改动范围

1. **离线规划器**（`src/agent/runtime/mock-planner.ts`）：
   - 未命中任何规则的默认分支不再写入与输入无关的固定流程，改为说明离线演示支持的范围（示例流程、时间线、对比表、思维导图、海报，以及整理 / 体检 / 解释类指令）并给出切换真实模型的入口；支持范围与切换入口以导出的 `MOCK_DEMO_SCOPE` / `MOCK_SWITCH_HINT` 单一事实来源供界面复用。
   - 明显是「流程」类措辞的输入（在 `FLOW_REQUEST_RE` 命中）继续生成三步示例流程，标题取自输入主题；步骤名固定为「需求输入 / 处理执行 / 结果输出」并如实说明「只是占位」。
   - 全部回复文本改用 `describeElements` / `formatElementNameList`（`src/canvas/elementDisplayName.ts`）给出的元素名称指代元素；去掉「C 的 registry」「chip」「工具执行」等内部说法，与界面用词（「执行记录」）一致。
   - 就地微调三个快捷项在离线演示下各有确定效果或如实说明：精简文案截短文字、统一排版风格套用统一尺寸与配色、扩展关联节点说明需要真实模型。
2. **界面文案**（`src/app/modeLabel.ts`、`src/app/ui/LandingHero.tsx`、`src/app/ui/SelectionToolbar.tsx`、`src/app/App.tsx`）：Mock 模式下起始页给出一行不小于 12px 的离线演示说明（当前是离线演示、不连接大模型、支持范围、如何切换）；「就地微调」入口在 Mock 模式下的悬停提示与展开面板内说明「只有固定效果」。
3. **`@` 提及组合**（`src/agent/skills/catalog.ts`）：`composePromptWithContext` 组合出的用户消息只写元素名称，不再回显 `(el-id-…)`，也不嵌套引号（该文本会作为用户消息显示在对话里；元素 ID 仍由 ContextBuilder 通过 `mentionedIds` 结构化注入 `<canvas_context>`）。
4. **就地微调快捷项定义**（`src/agent/skills/inlineQuickActions.ts`）：把三个快捷项的 `label` 与 `prompt` 抽成工具条与离线规划器共用的单一事实来源，避免两边各写一份导致措辞失配。
5. **测试与评测**：新增单测（`mock-planner-honesty.test.ts`、`mock-first-run-honesty.test.tsx`）与真机 E2E（`e2e/specs/f9-ux-audit/issue-149-mock-first-run-honesty.spec.ts`，标签 `@F9.7`）；同步依赖旧措辞的既有单测与三条 `eval:mock` golden（回复由元素 ID 改为元素名称）。

## 非目标（Non-goals）

- 不改 Mock 已支持的规则型能力（时间线、对比表、体检、整理、周报等）及其评测基线，只改指代方式与默认真实性。
- 「有可用真实模型时默认改用真实模型」涉及策略取舍，不在本次实施范围（由三人讨论决定）。
- 不改动 `src/shared/` 公共契约、`src/canvas/elementDisplayName.ts` 与 `e2e/helpers/a11y.ts`（公共基线）。
- 不改全站既有小字号（由另一条 issue 统一治理），只保证本次新增文字不小于 12px。

## 关联

- GitHub Issue: #149
- 增量规格：`specs/agent-runtime/spec.md`（离线规划器回复的诚实性与元素命名）、`specs/workbench-ui/spec.md`（起始页与就地微调入口的模式说明）
- E2E 功能点：`F9.7`
- 依赖的既有改动：#163（同轮工具结果去重）、#150（元素名称统一）、#162（起始页空白画布入口）、#146（追加布局）、#147（工具条收纳与下移）
