## Why

#327 改进工作台审批、附件和模型选择。

## What Changes

两个输入入口复用文件读取逻辑。发送时把文本拼接为参考资料，历史中折叠长消息。未设置偏好且服务端已配置时选择在线模型。

## Capabilities

### New Capabilities

- workbench-composer: 改进工作台审批、附件和模型选择

## Impact

附件随消息发送给当前模型，限制单个文件 128 KiB 和 32000 字符。明确选定 Mock 后保留该偏好。
