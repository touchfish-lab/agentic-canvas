# image-input Specification

## Purpose
让用户能把图片（选择/粘贴，最多 4 张、单张 ≤2MB）随消息发给 Agent：图片作为 provider image content block 进入模型，写入 AgentSession 支持多轮引用与刷新恢复，用户消息侧展示缩略图。

## Requirements

### Requirement: 图片附件进入模型

用户必须（MUST）能在 Agent 输入框选择或粘贴 PNG/JPEG/WebP/GIF 图片；图片必须（MUST）作为 provider image content block 发送，而不是只发送文件名。

#### Scenario: 识别产品图
- **WHEN** 用户附上一张产品图并询问“这是什么”
- **THEN** provider 收到 base64 image block，模型直接识别图片

### Requirement: 附件持久化与限制

系统必须（MUST）限制图片数量与单张大小；成功的图片必须（MUST）写入 AgentSession 并在刷新后恢复。

#### Scenario: 刷新后继续追问
- **WHEN** 用户发送图片后刷新页面并继续提问
- **THEN** 历史 user 消息仍携带该图片
