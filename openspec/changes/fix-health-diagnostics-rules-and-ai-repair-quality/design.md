## Context
#325  修复健康胶囊误报标题/便签/分区底框孤立与漏报重叠空白，根治「交给 AI 修复」拉成 30% 一字横排及批删死锁
## Goals / Non-Goals
遵循 #325 的验收范围，保持共享类型兼容。
## Decisions
诊断与布局共用容器判定。连线稀少时不强制构建关系，修复优先保持语义。
## Risks / Trade-offs


- 前置 issue：关联产品体验总专项 #238；与 #293（`szzhangkkk` 负责 `HealthCapsule` 诊断面板 UI，明确不改 `rule-engine.ts`）天然解耦互补；与「容器底框 Z-index 置底」issue 配合后场景 10 体验完全闭环。
- 是否被阻塞：否

