## ADDED Requirements

### Requirement: 同源上下文光圈计算

上下文构建层必须（MUST）把 `nearbyLimit`、`historyLimit` 与 `maxChars` 预算参数抽为共享配置常量（`SHARED_CONTEXT_BUDGET` / `resolveCanvasContextBudget`），由 Agent Harness 实际请求构建路径与画布上下文光圈路径共同使用；当指令栏存在自动选区或手动引用 Chip 时，光圈路径必须（MUST）以同源参数调用 `buildCanvasContext` 并提取 `nearby` 元素 ID 集合，确保同一快照与选区下光圈 ID 集合与实际注入模型上下文的 `nearby` ID 集合完全相等；指令栏引用 Chip 清空时必须（MUST）返回空集合使光圈消失。

#### Scenario: 光圈与 Harness 实际注入的 nearby 集合完全一致
- **WHEN** 在同一 `CanvasStore` 快照、选区与手动引用集合下，分别通过 Harness 上下文构建路径与光圈派生路径计算周边元素
- **THEN** 两者产出的 `nearby` 元素 ID 集合完全相等

#### Scenario: Chip 清空时光圈集合为空
- **WHEN** 指令栏中既无选区 Chip 也无手动 `@` 引用 Chip
- **THEN** 光圈派生路径返回空集合，画布不渲染任何上下文光圈
