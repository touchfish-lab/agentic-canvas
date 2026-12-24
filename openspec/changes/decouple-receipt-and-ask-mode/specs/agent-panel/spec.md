## ADDED Requirements

### Requirement: 工作台输入区提供显式画布权限模式切换（Agent 编辑 / Ask 只读）
工作台底部统一指令栏与右侧/全屏对话面板的控制栏 SHALL 提供显式画布权限模式选择器（`Agent 编辑` 与 `Ask 只读`），默认 `Agent 编辑`，持久化保存至本地工作台偏好，并在本轮执行期间禁用切换。

#### Scenario: 切换 Ask 只读并刷新页面后状态持久化
- **WHEN** 用户在控制栏点击画布权限选择器（`data-testid="canvas-write-mode-trigger"`）并选择 `Ask 只读`（`data-testid="canvas-write-mode-ask"`）
- **THEN** 当前会话切换至只读权限模式，选择结果持久化至 `WorkbenchPreferences`；刷新页面后仍保持 `Ask 只读`
- **AND** 本轮 Agent 运行期间（`busy = true`）权限选择器保持禁用，防止运行中途变更权限边界
