## Why

#324 全选后直接排版会把标题和分区混入内容网格，破坏原有层次。撤销操作还需要还原编辑前的贡献归属，方便协作成员核对结果。

## What Changes

选区工具条和排版计算共用 layoutCards。根据中位宽度排除横幅，区分可排版数量和选区总数。保留现有撤销事务并验证归属恢复。

## Capabilities

### New Capabilities

- workbench-selection-layout: 保护标题与分区并改进多选排版

### Modified Capabilities

- workbench-ui

## Impact

超宽且矮的普通内容可能被识别为横幅，可缩小选区单独操作。
