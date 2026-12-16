## Why

#323 模型可能在连线仍穿过节点时误报修复成功，也可能在流中断后重复生成同一批操作。需要让回执反映画布实况，并让异常编辑及时停止。

## What Changes

工具完成后返回最多 20 项几何告警。相同目标第六次修改提示收敛，第八次停止。第 20 次元素编辑提示收尾，第 24 次停止。只读调用不计入编辑次数。

## Capabilities

### New Capabilities

- workbench-resilience: 提供布局反馈并限制重复修改

### Modified Capabilities

- agent-harness

## Impact

仅当本步没有正文、参数片段和完整调用时才允许自动重试，每轮最多一次，避免重复展示或写入。协议清洗保留代码块。
