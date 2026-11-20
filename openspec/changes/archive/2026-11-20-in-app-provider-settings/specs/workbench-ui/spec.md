## ADDED Requirements

### Requirement: 设置抽屉应用内供应商配置与即时热切换

设置抽屉的「模型与供应商」区块必须（MUST）提供图形化的供应商配置面板，内置常用预设（DeepSeek / OpenAI / Anthropic / OpenRouter / Ollama 本地 / 自定义）、Base URL、带显隐切换的 API Key 输入框、模型名及快捷模型胶囊、联网/视觉复用选项，以及「测试连接」「保存并启用」「清除本地密钥」操作；保存成功后工作台必须（MUST）在不刷新页面的前提下立即刷新运行模式选项并自动启用对应真实供应商。

#### Scenario: 在设置抽屉配置 DeepSeek 并一键测试与启用

- **WHEN** 用户在设置抽屉点击「DeepSeek」预设、输入 API Key，依次点击「测试连接」与「保存并启用」
- **THEN** 界面展示连通性测试结果，保存成功后顶栏与设置中的模式状态立即热切换为 `DeepSeek · deepseek-chat`，且明文 API Key 不会写入浏览器 `localStorage`
