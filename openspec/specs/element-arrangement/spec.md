# element-arrangement Specification

## Purpose
TBD - created by archiving change canvas-scene-interaction. Update Purpose after archive.

## Requirements

### Requirement: 自动整理

系统必须（MUST）提供 `arrange_elements`，支持 grid/row/column，只修改位置，并作为一条可撤销事务提交。

#### Scenario: 整理 4 个图形

- **WHEN** 用户要求把 4 个选中图形排成 2×2
- **THEN** 4 个元素位置不重叠并落在安全区，事务包含 4 个 update
