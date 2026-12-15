## Why

#247 · 真实网关的 SSE 数据与静态类型不同，非文本增量到达回复去重逻辑后使工作台白屏。

## What Changes

在兼容适配器中验证文本，同时继续处理同帧推理和工具调用。

## Capabilities

### Modified Capabilities
- agent-runtime: 兼容流式增量的内容类型

## Impact

只修改 OpenAI 兼容适配器和回归测试。调用接口和服务端配置保持不变。
