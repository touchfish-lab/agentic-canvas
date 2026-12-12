## ADDED Requirements
### Requirement: 工作台设置与模型选择
系统 SHALL 提供模型、搜索、外观、画布、协作和存储子页，模型选择仅列出已启用模型及 Mock 和设置入口。
#### Scenario: 无服务商
- **WHEN** 打开尚未配置服务商的工作台
- **THEN** 可以使用 Mock 并从设置配置服务商，不显示虚构的可用模型
#### Scenario: 选择服务商
- **WHEN** 用户选择另一个档案的启用模型
- **THEN** 切换服务商并使用所选模型
### Requirement: 工作台画布交互
系统 SHALL 支持光标锚点缩放、平移和右键操作，保留主线语义缩放及改动回执。
#### Scenario: 缩放
- **WHEN** 用户按住 Ctrl 或 Command 滚轮缩放
- **THEN** 画布以指针为中心缩放，元素按缩放等级显示
