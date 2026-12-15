## Why

#321 修复多行文字与中远景阅读。

## What Changes

标签入库与旧文档显示共用 normalizeLabel，跳过代码围栏和盘符路径。按字宽估算换行与形状高度，菱形按中心内接矩形留白。

## Capabilities

### New Capabilities

- workbench-typography: 修复多行文字与中远景阅读

## Impact

实际字体由浏览器选择，极长不可分词和自定义字体仍需目测。
