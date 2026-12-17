## Why
#364 中用户要求连接已有矩形，助手却先重建后删除原件，并在审批处长时间等待。

## What Changes
- 对明确给出顺序、首尾名称的选区指令直接规划已有 ID 的增量连接。
- 原选区删除按试算确认并设置拒绝超时，按最终画布核对连接结果。

## Capabilities
### Modified Capabilities
- agent-panel: 选区保护及删除确认。

## Impact
装配、Harness、面板和回归测试。不改共享协议或画布事务格式。
