## Context

#321 修复多行文字与中远景阅读

## Goals / Non-Goals

沿用画布文档和现有工具协议，不迁移历史文件。

## Decisions

标签入库与旧文档显示共用 normalizeLabel，跳过代码围栏和盘符路径。按字宽估算换行与形状高度，菱形按中心内接矩形留白。

## Risks / Trade-offs

实际字体由浏览器选择，极长不可分词和自定义字体仍需目测。
