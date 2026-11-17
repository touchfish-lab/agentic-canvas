# image-input Specification

## Purpose

图片附件进入模型会话的输入链路。本规格约束输入框选择/粘贴 PNG/JPEG/WebP/GIF 的入口、数量与单张大小限制、以 provider image content block(而非文件名)发送的传输方式,以及附件写入 AgentSession 的持久化与刷新后恢复。目标是用户看到的图就是模型看到的图;不定义图片的生成、抓取与跨域代理(属服务端 web-search/图像能力)。

> 来源:`agent-web-and-images` 的规格增量已并入本文件。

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
