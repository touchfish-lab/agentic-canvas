# collaboration-summary Specification

## Purpose

定义多人协同「谁改了什么」上下文归因与版本总结汇报文案规范：从归因事务流重演有效编辑记录，区分本地用户、远程协作者与 AI Agent 三方贡献，生成准确的版本变化总结与可读汇报提纲，并严格隔离已删除元素 ID 避免引用幻觉。

## ADDED Requirements

### Requirement: 区分本地用户与远程协作者的归因上下文

`buildCanvasContext` 生成的 `HistorySummary` 必须（MUST）支持按 `localActorIds` 与 `peerNames` 区分本地用户（`local-user`）与远程协作者（`remote-user`），输出 `actorRole`、`actorLabel` 与简明动作描述，供模型直接回答「谁改了什么」。

#### Scenario: 多人协同写入后构建上下文

- **WHEN** 本地用户与远程协作者先后在画布创建或修改元素，调用 `buildCanvasContext` 并传入 `localActorIds` 与 `peerNames`
- **THEN** 对应 `HistorySummary` 条目分别带有 `actorRole: "local-user"` 与 `actorRole: "remote-user"` 及可读参与者名称，且保持 `estimatedChars` 与 `renderCanvasContext` 输出长度一致

### Requirement: 有效事务重演与版本总结汇报工具

系统必须（MUST）提供纯函数 `buildCanvasVersionSummary` 与只读工具 `summarize_canvas_history`，基于 `resolveActiveTransactions` 过滤已撤销事务后按时间正序重演元素状态：必须（MUST）还原被删除元素在删除前的名称，统计本地用户、远程协作者与 AI Agent 三方贡献，按 `focus` 输出版本总结或汇报文案提纲，且返回的 `affectedIds` 必须（MUST）仅包含当前画布存活的元素 ID。

#### Scenario: 混合编辑、删除与撤销后的版本总结

- **WHEN** 事务流中先后发生远程协作者创建节点、Agent 扩充流程、本地用户删除某节点以及撤销其中一轮次，随后调用 `summarize_canvas_history`
- **THEN** 返回结果包含三方贡献统计、被删除节点的原始名称、已排除被撤销轮次，且 `affectedIds` 不包含已删除或已撤销元素 ID，不产生任何写入事务
