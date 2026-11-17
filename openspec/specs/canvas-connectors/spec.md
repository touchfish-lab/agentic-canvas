# canvas-connectors Specification

## Purpose
画布连接线的创建、锚点与路由。本规格约束从已有元素连接点创建 connector(禁止自连 / 连到 connector)、锚点持久化与端点跟随、圆角正交折线路由与箭头渲染;不定义协同广播与冲突收敛(属 canvas-collaboration)。

## Requirements

### Requirement: 从已有元素创建连接

用户必须（MUST）能从选中的文本/图形连接点拖到另一个文本/图形创建 connector；不得（MUST NOT）允许自连或连接到 connector。

#### Scenario: 连接两个图形
- **WHEN** 用户从图形 A 的右侧连接点拖到图形 B 上松手
- **THEN** 创建一条 `fromId=A`、`toId=B`、`fromAnchor=right` 的 connector，并作为一条用户事务提交

#### Scenario: 空白处松手
- **WHEN** 用户拖到画布空白处松手
- **THEN** 不创建元素，选择状态保持

### Requirement: 锚点持久化与跟随

connector 必须（MUST）保存显式锚点；两端元素移动或缩放后，端点必须（MUST）按锚点重新计算。

#### Scenario: 移动端点元素
- **WHEN** 连接建立后移动图形 B
- **THEN** connector 终点仍贴合 B 的对应锚点

### Requirement: 正交折线渲染

connector 必须（MUST）以圆角正交折线渲染；两端节点包围盒不重叠时，路径不得（MUST NOT）穿过任一节点内部。

#### Scenario: 左右连接
- **WHEN** A 的右锚点连接 B 的左锚点
- **THEN** 连线从 A 右侧向外，经水平/垂直肘点进入 B 左侧，拐角为圆角
