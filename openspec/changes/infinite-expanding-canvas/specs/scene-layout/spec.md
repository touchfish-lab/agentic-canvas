## ADDED Requirements

### Requirement: 高密度思维导图动态扩张画幅
`mindmap` 布局引擎必须（MUST）保底 `1200×800` 画幅，并在一级分支或二级叶子数量较多时按节点自然高度与留白自动扩张 `layout.width` 与 `layout.height`，避免密集节点被强行压扁或字号过小，同时仍满足零重叠与安全边距校验。

#### Scenario: 8 分支 32 叶高密度思维导图自动扩张画幅
- **WHEN** 调用 `layoutMindmap` 排版包含 8 个一级分支与 32 个带说明二级叶子的导图
- **THEN** 产出的 `layout.height > 800` 或 `layout.width > 1200`，每个节点保持舒适可读高度且通过 `validateSceneLayout`
