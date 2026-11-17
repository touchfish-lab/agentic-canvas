# element-arrangement Specification

## Purpose

定义元素自动整理契约:arrange_elements 工具支持 grid/row/column 排布,只修改元素位置,结果落在安全区且互不重叠,并作为一条可撤销事务提交。

## Requirements

### Requirement: 自动整理

系统必须（MUST）提供 `arrange_elements`，支持 grid/row/column，只修改位置，并作为一条可撤销事务提交。

#### Scenario: 整理 4 个图形

- **WHEN** 用户要求把 4 个选中图形排成 2×2
- **THEN** 4 个元素位置不重叠并落在安全区，事务包含 4 个 update
