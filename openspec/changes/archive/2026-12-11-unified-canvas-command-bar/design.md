# Design: 统一画布指令栏（#192）

## D1. `CanvasCommandBar` 三态组件与插槽挂载

- 新增 `src/agent/panel/CanvasCommandBar.tsx`，以 `useImperativeHandle` 暴露 `focus()` 句柄，挂载于 `WorkbenchShell` 的 `commandBar` 插槽，容器标注 `data-context-drop="command-bar"` 供后续 #198 拖拽引用复用。
- **破冰卡态（`elementCount === 0`）**：
  - 根节点携带 `data-testid="command-bar-launcher"`，在舞台内水平与垂直居中呈现；
  - 多行 `<textarea data-agent-input>` 占位文案为「粘贴一段 PRD / OpenSpec / 会议纪要，或输入主题…」；
  - 提交时若未挂载 `/` 技能，则自动拼接「把以下内容转成结构图（流程 / 架构 / 导图择优），优先使用 create_scene 或 create_elements：」+ 原文，走现有 `harness.send` 链路；
  - 展示 3 个破冰胶囊：
    1. 「粘贴文本转流程/架构图」：输入框有内容时直接拼接前缀发送，为空时聚焦输入框并提示粘贴；
    2. 「一句话发散思维导图」：以用户输入主题或默认主题发起思维导图生成；
    3. 「打开示例：含逻辑漏洞的订单状态流」：以 `origin: 'user'` 提交 `createFlawedOrderFlowSample()` 事务并适配视口；
  - 下方一行小入口「或从模板开始：流程图 · 架构图 · 思维导图」，复用 `TEMPLATES` 与既有 `data-testid="template-${id}"`。
- **底部常驻态（`elementCount > 0`）**：
  - 根节点携带 `data-testid="command-bar-docked"`，底部居中悬浮在舞台下方（随 `--workbench-drawer-inset` 自动避让浮层抽屉）；
  - 单行输入起步，支持点击展开/收起多行或 `Shift+Enter` 换行自动撑开；
  - 复用 `AddContextControl`（`+` 上下文菜单、上传参考图、`@` 提及、`/` 技能、导入画布）与 `ContextChipsRail`；
  - 承载思考强度、应用方式切换、模型参数覆盖及待确认审批卡（`dryrun-approval-card`），使用户无需展开右侧抽屉即可完成全部 Agent 协作控制。
- **创作工具岛避让**：
  - 将 `.stage-bottom-stack`（`FloatingToolbar`）收至舞台左侧居中竖排轨道，彻底避免与居中破冰卡及底部常驻指令栏重叠。

## D2. 选区跟随 Chip 与手动 `@` Chip 分离

- 在 `CanvasCommandBar` 内维护两类元素引用来源：
  - `manualMentionIds`：用户通过 `@` 提及或 `+` 菜单手动添加的元素 ID；
  - `autoSelectionElements`：根据 `selectedIds` 从实时 `canvasElements` 派生（自动排除已在 `manualMentionIds` 中的元素与当前选区中被用户临时点 `×` 忽略的元素，选区变更时自动重置忽略集）。
- `ContextChipsRail` 同步支持 `selectionElements`（渲染 `data-testid="selection-chip-${id}"`，`data-chip-source="selection"`）与 `mentionedElements`（渲染 `data-testid="mention-chip-${id}"`，`data-chip-source="manual"`）：
  - 画布框选 N 个元素 → 自动出现 N 个选区 Chip；
  - 取消选择 → 自动选区 Chip 全部消失，手动 `@` Chip 保留；
  - 提交时合并去重后的全部 Chip ID 通过 `onMentionedIdsChange` 注入 `ContextBuilder`（`mentionedIds`），同时由 `composePromptWithContext` 将可读名称拼入指令。
- 存在选区时，指令栏内渲染 `INLINE_QUICK_ACTIONS` 快捷胶囊（`精简文案`、`扩展关联节点`、`统一排版风格`），点击即携带当前选区 Chip 提交，兼容 Mock 离线规划器 `matchInlineQuickAction`。

## D3. 全应用唯一 Agent 文本输入框与选区工具条精简

- `src/app/ui/SelectionToolbar.tsx` 删除 `inlineOpen`、`inlinePrompt`、`inlineAiHint`、`onInlineAskAi` 及整套 `selection-inline-ai-*` 气泡 DOM；`selectionToolbarLayout.ts` 移除 `inlineAi` 收纳级。工具条上的 AI 按钮（`selection-ask-ai`）改为调用 `onFocusCommandBar()` 聚焦底部统一指令栏。
- `src/agent/panel/AgentPanel.tsx` 在 `variant="sidebar"`（右侧「对话与审计」抽屉）下只读渲染消息流、执行记录与空态引导，不再渲染 `<form className="agent-composer">` 与输入框。
- `src/app/App.tsx` 仅在 `view === 'feed'` 时挂载全屏对话视图的 `<AgentPanel variant="feed" />`（底层 `harness` 控制器仍由外层持有，切换视图零状态丢失）；画布视图下仅 `CanvasCommandBar` 挂载 `<textarea data-agent-input>`，任意视图下全应用 Agent 文本输入框计数恒为 `1`。

## D4. 含逻辑漏洞的订单状态流示例

- 在 `src/app/templates.ts` 新增 `createFlawedOrderFlowSample(canvasTheme?)`：
  - 主链路：`待支付` → `已支付` → `已发货` → `已完成`，以及 `待支付` → `已取消`；
  - 内置 3 类可被 `analyzeCanvasHealth(document)` 稳定检出的结构瑕疵：
    1. `isolated-node`：独立节点「售后退款审核」（无任何连线）；
    2. `overlapping-nodes`：「风控复核」与「异常人工介入」两图形面积重叠 > 45%；
    3. `empty-shape`：一条从「已取消」引出的空白图形（`text: ''`）。
  - App 中经 `commitCreate` 以 `origin: 'user'` 事务写入，并在下一帧执行视口适配。
