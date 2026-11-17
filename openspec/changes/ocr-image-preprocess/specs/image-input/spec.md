# image-input 规格增量

## ADDED Requirements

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
