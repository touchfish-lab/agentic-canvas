## Why

#325 改善便签墙体检与修复布局。

## What Changes

无边便签墙和分区使用独立的孤立节点豁免。普通形状按 4% 交叠面积判断，混合文本保留原容差。离线修复多节点时优先紧凑网格。

## Capabilities

### New Capabilities

- workbench-diagnostics: 改善便签墙体检与修复布局

## Impact

实际模型修复策略受提示词引导，按用户指定的行列仍允许生成横排。
