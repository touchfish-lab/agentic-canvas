## REMOVED Requirements

### Requirement: 多轮编辑回执须以最终文档为据

**Reason**: 原要求依赖约 428 行本地中文正则（`receipt-language.ts`）猜测自然语言编辑/只读意图并在误判时屏蔽流式正文或以模板覆写回复，经真实在线大模型 35 题评测证实会导致只读总结、周报撰写与空 `@` 提及解释被误删覆写，维护成本高且本质脆弱。

**Migration**: 由下方新增 Requirement「聊天正文与真实事务回执解耦及 Ask 只读物理权限」接管：聊天流永久实时透传完整正文，画布改动事实完全由 `CanvasStore` 同步提交事务与独立 `ChangeReceipt` 胶囊核对呈现，事前只读边界由显式 `Ask 只读` 权限开关通过工具列表物理裁剪与写路径双层拦截保障。

## ADDED Requirements

### Requirement: 聊天正文与真实事务回执解耦及 Ask 只读物理权限

真实模型执行后的画布事实核对（`EditReceipt`）MUST 严格基于本轮同步提交到 `CanvasStore` 的归因事务与最终文档快照生成，不得（MUST NOT）通过自然语言正则猜测用户意图来截断、屏蔽或覆写模型的流式回复正文，画布改动事实与聊天正文彻底解耦；同时 Runtime MUST 支持显式只读权限模式（`writeMode = 'ask'`），物理裁剪写工具并阻断一切 Agent 写入。

#### Scenario: 聊天流始终保留完整正文，改动事实由真实事务独立核对

- **WHEN** 用户发起只读总结、周报撰写、空 `@` 提及解释或画布编辑指令，真实在线模型返回流式正文（无论是否发生画布写入）
- **THEN** `ProviderRuntime` 实时透传全部 `text-delta`，绝不因自然语言措辞将回复覆写为「本轮未改变画布。」或插入伪进度文本「正在核对修改。」
- **AND** `EditReceipt.summarize()` 仅基于本轮同步观测到的 `CanvasStore` 真实提交事务与 `before`/`after` 差异产出客观改动清单；原地 `ChangeReceipt` 胶囊仅在存在真实改动时呈现并绑定按轮撤回

#### Scenario: 工具自报影响列表与真实 Store 提交偏差时以真实提交为准

- **WHEN** 工具返回额外元素、遗漏级联删除对象、伪造未落库事务，或提交后对象被人工/重入事务改写
- **THEN** `EditReceipt` 只认领本轮经 `captureCommit` 同步观测且在终态仍保持该提交版本的改动，保留级联删除事实，标记未核实写工具调用且绝不认领人工编辑

#### Scenario: 中途中断或异常终止时仅结算已落盘的真实改动

- **WHEN** 轮次因达到步数上限、循环熔断、超时、服务失败或用户停止而提前结束
- **THEN** 若本轮存在真实落盘改动，系统依最终快照结算一次客观改动清单并保留原始停止原因；若未发生真实落盘改动，不凭空输出覆写模板

#### Scenario: Ask 只读模式物理裁剪写工具并阻断一切 Agent 写入

- **WHEN** 用户在工作台切换到显式 `Ask 只读` 权限模式（`writeMode = 'ask'`）
- **THEN** `ProviderRuntime` 仅向模型暴露只读工具白名单（`search_elements`、`inspect_canvas`、`summarize_canvas_history`、`web_search`、`research_web`、`research_brief`、`analyze_reference`），不包含任何画布写入工具
- **AND** 即使模型或脚本强行发起写工具调用或提交 `origin = 'agent'` 事务，Harness 中间件与 Store 写端口均直接拒绝，保证零画布修改

#### Scenario: 思维导图节点超限给出结构化客观提示

- **WHEN** `create_scene(template="mindmap")` 因分支节点总数超过上限被工具层结构化拒绝（返回 `mindmapOverflow`）且同轮后续未成功创建合规导图
- **THEN** `EditReceipt` 通过结构化字段产出精确的节点上限提示，不依赖正则解析模型回复正文
