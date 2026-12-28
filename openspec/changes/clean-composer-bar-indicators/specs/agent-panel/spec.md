## ADDED Requirements

### Requirement: 指令栏保持纯弹性空白占位与中性权限选择器样式
工作台输入区动作栏的 `.composer-spacer` MUST 仅作为布局弹性空白占位元素，不得通过伪元素注入「可联网」文本；画布权限模式选择器（`.composer-write-mode-trigger`）在 `Ask 只读` 状态下 SHALL 沿用控制栏中性语义样式，通过锁形图标与「只读」文案清晰标识，不再叠加额外琥珀色背景框。

#### Scenario: 联网搜索就绪且切换到 Ask 只读时控制栏保持紧凑中性风格
- **WHEN** 工作台已配置联网搜索（`data-search-ready="true"`）且画布权限切换为 `Ask 只读`
- **THEN** 动作栏弹性占位元素不额外注入「可联网」伪元素文字
- **AND** 画布权限选择器保持锁形图标与「只读」文案且与同排模型、思考强度选择器风格一致
