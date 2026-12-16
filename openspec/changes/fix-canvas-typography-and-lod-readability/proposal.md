## Why

#321 转义换行、中文孤字和菱形尖角会让流程判断难以阅读。缩小查看全图时如果只剩单行标题，用户还会失去分支的上下文。

## What Changes

标签入库与旧文档显示共用 normalizeLabel，跳过代码围栏和盘符路径。按字宽估算换行与形状高度，菱形按中心内接矩形留白。

用同一组缩放阈值判定场景文字、自由文字和连线的展示层级，修正旧规格与测试仍把 27% 当成远景的偏差。中景每行的码点上限统一读取 `LOD_SUMMARY_MAX_CHARS`。

## Capabilities

### New Capabilities

- workbench-typography: 修复多行文字与中远景阅读

### Modified Capabilities

- canvas-rendering

## Impact

实际字体由浏览器选择，极长不可分词和自定义字体仍需目测。
