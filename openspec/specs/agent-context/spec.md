# agent-context Specification

## Purpose

定义发送给模型的上下文构建契约:按画布当前状态构建结构化上下文(元素与连线可辨识),对持久化历史做摘要与压缩且不丢失信息,真实 provider 与 Mock 的上下文保持一致,token 预算按真实请求计量而非估算。

## Requirements

### Requirement: 画布上下文构建

ContextBuilder 必须（MUST）从当前 CanvasStore 快照构建 CanvasSummary、SelectedElements、NearbyElements；不得（MUST NOT）把未裁剪的完整文档直接注入 prompt。

#### Scenario: 选中元素优先
- **WHEN** 用户选中一个元素并发起指令
- **THEN** 上下文包含该元素的完整字段，并优先于附近元素和摘要

#### Scenario: 大画布裁剪
- **WHEN** 画布元素超过上下文预算
- **THEN** 摘要保留数量/类型/区域信息，附近元素按距离截断，选中元素不丢失

### Requirement: 历史摘要

ContextBuilder 必须（MUST）把归因事务按 episode 压缩成 HistorySummary，包含谁改了什么、影响了哪些元素，供后续 turn 使用。

#### Scenario: 多轮修改
- **WHEN** 用户连续两轮修改同一组元素
- **THEN** 第二轮上下文包含第一轮的简短变更摘要，而不是完整事务数组

### Requirement: 压缩不丢历史

压缩必须（MUST）覆盖全部历史：压缩后的请求内容与旧消息集合必须完整拼回原始消息集合，不得（MUST NOT）因让位当前 turn 而静默丢弃中间段落；摘要必须（MUST）读取裁剪工具结果之前的原文。

#### Scenario: 严格预算只容得下当前 turn
- **WHEN** 预算只够保留当前 turn
- **THEN** 被挤出的历史仍以摘要形式进入请求（`oldMessages` 与 `messages` 合并等于原始消息集合）

#### Scenario: 旧工具结果很大
- **WHEN** 历史中含有超长工具结果且触发压缩
- **THEN** 发送给 provider 的工具结果被裁剪，但摘要基于裁剪前原文生成，摘要中不出现 `[tool result pruned` 占位符

### Requirement: 真实 provider 上下文一致

Mock 与真实 provider 必须（MUST）使用同一个 ContextBuilder 输出结构；provider 适配层不得（MUST NOT）自行拼接画布 JSON。

#### Scenario: 切换 provider
- **WHEN** 组装层从 Mock 切换到 OpenAI 兼容 provider
- **THEN** harness 收到的系统/用户上下文结构不变

### Requirement: 预算按真实请求计量

EstimatedChars 必须（MUST）等于渲染后 system 文本的字符数（含身份说明与 pretty JSON），不得（MUST NOT）用紧凑 JSON 估算；预算不足逐出的元素必须（MUST）以 `omitted` 字段告知模型，目录不得（MUST NOT）重复收录已由 selected 给出的元素。

#### Scenario: 元素较多的画布
- **WHEN** 画布有 30 个元素且未配置 contextWindow
- **THEN** elementIndex 完整包含全部元素，omitted 为 0，且 estimatedChars 与 `renderCanvasContext` 输出长度一致

#### Scenario: 预算不足
- **WHEN** maxChars 小于全部元素所需
- **THEN** 裁剪顺序为历史 → 元素目录尾部 → 附近元素，选中元素保留，omitted 大于 0

### Requirement: 连线在上下文中可辨识

connector 进入上下文时必须（MUST）携带 `from`/`to` 端点；画布范围与附近元素距离必须（MUST）忽略 connector 的包围盒投影，改用两端元素中心的中点。

#### Scenario: 只有一条连线的画布
- **WHEN** 画布上两个节点由一条 connector 相连
- **THEN** 上下文里该 connector 含 from/to，summary.bounds 只按节点计算，nearby 按线段中点排序

### Requirement: 长会话压缩摘要置顶保留元素 ID
当 `planCompaction` 对超预算历史执行确定性摘要生成与尾部截断时，如果待压缩消息正文或工具调用参数中出现过 `el-*` 格式的画布元素 ID，摘要必须在（MUST）首行置顶保留去重后的历史元素 ID 清单（上限 24 个），确保即使因长度超限截断后续对话详情，关键画布元素标识依然留存于上下文中。

#### Scenario: 严格预算截断后元素 ID 仍留存摘要顶部
- **WHEN** 旧消息中包含多个 `el-*` 画布元素 ID 且后续附带大量长文本导致 `truncateSummary` 触发多次截断
- **THEN** 生成的 `plan.summary` 首行以 `历史涉及元素:` 开头并保留前序出现的核心元素 ID，不因尾部裁剪而全部丢失

### Requirement: 同源上下文光圈计算

上下文构建层必须（MUST）把 `nearbyLimit`、`historyLimit` 与 `maxChars` 预算参数抽为共享配置常量（`SHARED_CONTEXT_BUDGET` / `resolveCanvasContextBudget`），由 Agent Harness 实际请求构建路径与画布上下文光圈路径共同使用；当指令栏存在自动选区或手动引用 Chip 时，光圈路径必须（MUST）以同源参数调用 `buildCanvasContext` 并提取 `nearby` 元素 ID 集合，确保同一快照与选区下光圈 ID 集合与实际注入模型上下文的 `nearby` ID 集合完全相等；指令栏引用 Chip 清空时必须（MUST）返回空集合使光圈消失。

#### Scenario: 光圈与 Harness 实际注入的 nearby 集合完全一致
- **WHEN** 在同一 `CanvasStore` 快照、选区与手动引用集合下，分别通过 Harness 上下文构建路径与光圈派生路径计算周边元素
- **THEN** 两者产出的 `nearby` 元素 ID 集合完全相等

#### Scenario: Chip 清空时光圈集合为空
- **WHEN** 指令栏中既无选区 Chip 也无手动 `@` 引用 Chip
- **THEN** 光圈派生路径返回空集合，画布不渲染任何上下文光圈
