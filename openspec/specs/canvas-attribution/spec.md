# canvas-attribution Specification

## Purpose

画布元素的写入来源标识。本规格约束从 Store 的归因事务流(含 `reverts` 撤销/重做回退关系)推导每个元素最后有效写入者的规则,以及在渲染层、统计图例与检查器中区分「本地用户 / Agent / 远程协作者」的视觉呈现。归因是纯派生视图,不改动元素持久化 Schema,也不新增写入路径。

> 来源:`a-canvas-polish-and-collab` 的规格增量已并入本文件。

## Requirements

### Requirement: 基于事务流的元素归因着色与筛选

画布系统必须（MUST）能够从 Store 的 `transactions` 归因事务流（含 `reverts` 撤销/重做回退关系）准确推导每个元素的最后有效写入归因，区分本地用户操作（`user`）、Agent 工具操作（`agent`）与远程协作者操作（`remote`），并在开启归因着色时在画布渲染层、统计图例及右侧检查器中给出可区分的视觉标识。

#### Scenario: 区分本地用户、Agent 与远程协作者归因

- **WHEN** 画布中同时存在本地用户创建的元素、Agent 创建或修改的元素以及远程用户同步写入的元素，且归因着色处于开启状态
- **THEN** 三类元素分别呈现各自来源的归因徽标与色彩标识，图例准确统计各来源元素数量

#### Scenario: 撤销操作恢复历史归因

- **WHEN** Agent 创建某元素后本地用户修改了该元素，随后用户执行撤销回退该次修改
- **THEN** 该元素的有效归因恢复为 `agent`
