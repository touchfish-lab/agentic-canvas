## Why

#324 保护标题与分区并改进多选排版。

## What Changes

选区工具条和排版计算共用 layoutCards。根据中位宽度排除横幅，区分可排版数量和选区总数。保留现有撤销事务并验证归属恢复。

## Capabilities

### New Capabilities

- workbench-selection-layout: 保护标题与分区并改进多选排版

## Impact

超宽且矮的普通内容可能被识别为横幅，可缩小选区单独操作。
