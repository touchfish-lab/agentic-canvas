## Why

#238 · 输入 320 的首位 3 被提前改成 24，反复改变图形并污染撤销历史。

## What Changes

检查器保留数字草稿，提交才按边界约束，空值或取消恢复原值。

## Capabilities

### Modified Capabilities

- workbench-ui: 检查器精确输入

## Impact

仅工作台局部交互及测试，不改变文档格式与服务端。
