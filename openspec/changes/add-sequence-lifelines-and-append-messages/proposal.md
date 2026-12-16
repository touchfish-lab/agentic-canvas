## Why

#337 的 V2 场景 13 需要从五位参与者的消息顺序读出 OAuth2 与 Passkey 登录过程。既有流程图把多条往返消息画在同一高度，追问刷新锁竞争时又容易变成无连线表格。

## What Changes

- 支持 sequence 结构化场景，按参与者排列角色头和垂直生命线，按输入顺序编号并连接消息两端。
- 复用 reflow_scene 按 sceneId 追加消息，保留原有步骤、列坐标和外部引用。
- 增补工具参数、模型使用指引与真实事务、浏览器回归。

## Capabilities

### New Capabilities

- `sequence-layout`：角色与消息的确定性时序布局，以及同场景多轮追加。

### Modified Capabilities

无。

## Impact

涉及画布场景布局、校验、工具与场景编辑入口。沿用现有 scene、shape、text 和 connector 数据模型及主题。
