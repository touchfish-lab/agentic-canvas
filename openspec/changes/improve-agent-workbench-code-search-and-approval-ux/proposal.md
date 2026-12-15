## Why

#327 用户在破冰卡附加代码后常会切换到抽屉发送。文件随入口切换丢失、搜索词不可见或模型意外切回离线都会让用户误判实际发送内容。

## What Changes

两个输入入口共享文件、读取状态与清除操作。发送时把文本拼接为参考资料，历史中折叠长消息。未设置偏好且服务端已配置时选择在线模型。

## Capabilities

### New Capabilities

- workbench-composer: 改进工作台审批、附件和模型选择

### Modified Capabilities

- workbench-settings

## Impact

附件随消息发送给当前模型，限制单个文件 128 KiB 和 32000 字符。明确选定 Mock 后保留该偏好。
