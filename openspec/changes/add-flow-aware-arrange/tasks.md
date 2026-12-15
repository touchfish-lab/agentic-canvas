## 1. 分层算法

- [x] 1.1 新增 `src/canvas/layout/dagArrange.ts`（`computeFlowLayoutUpdates`）
- [x] 1.2 单测覆盖链、分叉汇合、环、孤立点、多连通分量、画板边界、确定性与补丁省略

## 2. 排版浮层

- [x] 2.1 `MultiLayoutPopover` 增加可选流向分组
- [x] 2.2 `SelectionToolbar` 接收 `flowConnectors` 并提交一条位置事务
- [x] 2.3 `App.tsx` 只在工具条挂载处传入两端都在选区内的连线

## 3. 规格

- [x] 3.1 OpenSpec change `add-flow-aware-arrange` 通过严格校验
