# optimize-canvas-interactions Specification

## Purpose
减少拖动和悬停时的重复渲染，使预览、行内编辑和最终落点保持一致。图元移出画板或被删除时，维护正确的选区、对齐和撤销行为。

## Requirements

### Requirement: 悬停单个元素时
工作台 SHALL 在悬停单个元素时，未变化的节点复用原渲染。
#### Scenario: 悬停单个元素时
- **WHEN** 悬停单个元素时
- **THEN** 未变化的节点复用原渲染

### Requirement: 连续移动指针时
工作台 SHALL 在连续移动指针时，每帧至多提交一次预览，结束时采用最新坐标。
#### Scenario: 连续移动指针时
- **WHEN** 连续移动指针时
- **THEN** 每帧至多提交一次预览，结束时采用最新坐标

### Requirement: 双击编辑时
工作台 SHALL 在双击编辑时，静态标签隐藏且多行输入完整显示。
#### Scenario: 双击编辑时
- **WHEN** 双击编辑时
- **THEN** 静态标签隐藏且多行输入完整显示

### Requirement: 起终点已知时
工作台 SHALL 在起终点已知时，流式虚影与正式连线使用相同的圆角正交路由。
#### Scenario: 起终点已知时
- **WHEN** 起终点已知时
- **THEN** 流式虚影与正式连线使用相同的圆角正交路由

### Requirement: 画板外微调和对齐时
工作台 SHALL 在画板外微调和对齐时，保留合法越界位置，Escape 取消当前手势。
#### Scenario: 画板外微调和对齐时
- **WHEN** 画板外微调和对齐时
- **THEN** 保留合法越界位置，Escape 取消当前手势

### Requirement: 删除节点时
工作台 SHALL 在删除节点时，清除失效选区并避免重复广播，非 Mac 支持 Ctrl+Y。
#### Scenario: 删除节点时
- **WHEN** 删除节点时
- **THEN** 清除失效选区并避免重复广播，非 Mac 支持 Ctrl+Y
