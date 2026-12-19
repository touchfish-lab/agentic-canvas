## MODIFIED Requirements

### Requirement: 自动整理

系统必须（MUST）提供 `arrange_elements`，支持 grid/row/column，只修改位置，并作为一条可撤销事务提交；当待整理元素总宽或总高超过默认 `1200×800` 画幅时，系统必须（MUST）随自适应扩张画布自然向外延展排布，不得（MUST NOT）因超出固定 `1200×800` 上限而拒绝整理。

#### Scenario: 整理 4 个图形

- **WHEN** 用户要求把 4 个选中图形排成 2×2
- **THEN** 4 个元素位置不重叠并落在安全区，事务包含 4 个 update

#### Scenario: 整理大批量元素自动突破 1200×800 限制

- **WHEN** 用户调用 `arrange_elements(layout="row")` 整理 10 个宽 `200px` 的图形
- **THEN** 10 个图形按统一间距横向零重叠排布并自然扩展至 `x > 1200`，不报错拒绝
