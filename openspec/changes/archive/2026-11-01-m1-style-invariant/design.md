# Design

## Context

`checkStructureInvariants`(`src/canvas/invariants.ts:59`)是所有画布数据进入 store 的唯一收口:构造注入、`reset`、事务提交三处都调用它(`src/canvas/store.ts:84` / `:143` / `:360`)。审查整改 5.2 在该处补了 `position` / `size` / `text` / `shapeKind` / 锚点的运行时校验,但漏了 `style`。

`style` 是数据模型的必填字段(`src/shared/element.ts:81`),渲染层对其整体解引用:

- `src/canvas/renderer/ElementView.tsx:34` 文本:`const style = element.style as TextElementStyle`,随后读 `style.textAlign`(`:49`)、`style.fontSize`(`:54`)等;
- `src/canvas/renderer/ElementView.tsx:76` 图形:`const style = element.style`,随后 `style.stroke`(`:77`)、`style.fill`(`:79`)、`style.borderRadius`(`:90`);
- `src/canvas/renderer/ElementView.tsx:168` 连线:`const style = element.style`,随后 `style.stroke`(`:169`)、`style.strokeDasharray`(`:184`)。

注意三处对 `style` 内部字段普遍有 `??` 默认值,但**没有一处对 `style` 本身兜底**。所以"某字段缺省"是可容忍的,"整个对象缺失"必然抛 `TypeError`,而 React 渲染期异常会把整块画布打死(白屏)。

## Goals / Non-Goals

- Goals:把"`style` 必须是对象"变成写入边界的不变量;把 5.2 的元素级字段完整性补进规格。
- Non-Goals:不校验 `style` 内部字段的取值(数值范围、枚举、类型);不在渲染层加兜底;不改数据模型类型;不改工具协议。

## Decisions

### D1:校验放不变量层,不放渲染层兜底

渲染层写 `element.style ?? {}` 能把白屏盖住,但那是**掩盖症状**:损坏数据仍在 store 里、仍会被持久化、仍会喂给后续的裁剪/导出/协同逻辑,只是暂时不炸。5.2 整改写明目标就是"必须在此拦截,由恢复链路以空画布兜底,而不是流入渲染层后崩溃"。因此渲染层保持零兜底 —— 它同时是这条不变量的天然断言:有人绕过边界写入,测试就会以 `TypeError` 的形式炸出来。

### D2:只校验"非 null 非数组对象",不逐字段校验

渲染层对 `style` 内部字段已有 `??` 默认值,缺失不会崩;真正致命的是整个对象缺失。逐字段校验(如 `textAlign ∈ {left,center,right}`、`0 ≤ opacity ≤ 1`)会与 C 线 `create_elements` 的 `style` schema 形成两套真相,而 C 线的 schema 才是模型侧的错误来源。**M2 收口时以工具 schema 为唯一真相**,store 侧只保留"结构性"的防御。本条把界限写进规格,避免以后有人拿它当"样式校验已就绪"。

判据用 `!style || typeof style !== 'object' || Array.isArray(style)`:数组通过 `typeof` 检查但是非法样式,必须单独排除。

### D3:位置放在 `position` / `size` 之后、`type` 分支之前

三类元素(text / shape / connector)都必填 `style`,检查与类型无关,放在类型分支前可避免在三处各写一遍,也保证错误信息统一。

### D4:错误信息带上后果说明

`画布元素 "x" 数据无效: "style" 必须是对象(缺失或非对象会在渲染层导致白屏)` —— 沿用既有 5.2 错误信息的句式,并显式写出后果,让看到日志的人不必再翻渲染层代码。

## Risks / Trade-offs

| 风险 | 影响 | 缓解 |
| --- | --- | --- |
| 某些历史 localStorage 数据缺 `style` | 恢复时被判损坏 → 空画布兜底 | 这是期望行为(与 5.2 一致:宁可空画布,不可白屏);恢复链路已实现"损坏提示 + 空画布" |
| A 线自身写入路径漏 `style` | 用户创建元素失败 | 已核对 `src/canvas/interactions/userTransactions.ts` 与持久化序列化均写入 `style`;测试覆盖用户创建链路,回归会在 CI 暴露 |
| 与 C 线 `create_elements` 的修法重复 | 两处都在补 `style` | 分工明确:C 线负责"产出正确的 style",A 线负责"拒绝错误的 style",两侧都必要且互补 |
