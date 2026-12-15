## Why

#323 提供布局反馈并限制重复修改。

## What Changes

工具完成后返回最多 20 项几何告警。相同目标第六次修改提示收敛，第八次停止。第 20 次调用提醒收尾，独立长任务继续采用既有整轮时限。

## Capabilities

### New Capabilities

- workbench-resilience: 提供布局反馈并限制重复修改

## Impact

仅在尚未发出正文且未执行工具时自动重试一次，避免重复展示或写入。协议清洗保留代码块。
