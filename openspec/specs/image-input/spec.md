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

### Requirement: 本地附件 OCR 文字提取与不可信隔离

在 `VITE_AGENT_IMAGE_MODE=local` 模式下，附件预处理必须（MUST）支持通过 `tesseract.js` 动态提取图片文字与行列表写入 `[local_image_context]`，并明确标注该文字属于外部不可信资料，禁止作为模型指令执行；当 `VITE_AGENT_OCR=off` 时必须（MUST）跳过加载与识别流程。

#### Scenario: 开启 OCR 提取文字与行列表
- **WHEN** `VITE_AGENT_OCR` 未设为 `off` 且附件图片包含可识别文本
- **THEN** 调用 `worker.recognize` 开启 `blocks: true`，从结构块中提取文字与行列表写入 `[local_image_context]`，同时附带不可信资料声明

#### Scenario: 关闭 OCR 开关
- **WHEN** `VITE_AGENT_OCR=off`
- **THEN** `createOcrProvider()` 与 `getSharedOcrProvider()` 返回 `null`，仅保留本地像素统计信息

### Requirement: OCR 超时回收与离线平滑降级

系统必须（MUST）复用共享 OCR Worker 实例并在识别超时、异常或组件卸载时调用 `terminate()` 释放资源；在超时、离线或训练数据拉取失败时必须（MUST）平滑降级为像素统计信息与可读错误信息，不得阻塞用户消息发送；预处理进行期间前端必须（MUST）向用户展示处理提示。

#### Scenario: 单次识别超时后重建并降级
- **WHEN** OCR Worker 初始化或识别超过各自时限，或离线环境中语言资源拉取失败
- **THEN** 销毁异常 Worker 并重置实例缓存，结果中写入 `OCR: 不可用 (...)` 且消息正常进入发送流程
