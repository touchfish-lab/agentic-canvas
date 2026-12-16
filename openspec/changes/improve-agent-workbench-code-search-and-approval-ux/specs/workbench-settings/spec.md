## MODIFIED Requirements

### Requirement: 工作台设置与模型选择
系统 SHALL 提供模型、搜索、外观、画布、协作和存储子页，模型选择仅列出已启用模型及 Mock 和设置入口。
#### Scenario: 无服务商
- **WHEN** 打开尚未配置服务商的工作台
- **THEN** 可以使用 Mock 并从设置配置服务商，不显示虚构的可用模型
#### Scenario: 选择服务商
- **WHEN** 用户选择另一个档案的启用模型
- **THEN** 切换服务商并使用所选模型

#### Scenario: 服务商已配置

- **WHEN** 用户首次打开已配置服务商的工作台，随后手动选择 Mock 并刷新
- **THEN** 首次必须（MUST）选择可用在线模型，刷新后保留用户明确选择的 Mock。
