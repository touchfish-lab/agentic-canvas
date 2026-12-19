## 1. 分层算法

- [x] 1.1 新增 `src/canvas/layout/dagArrange.ts`（`computeFlowLayoutUpdates`）
- [x] 1.2 单测覆盖链、分叉汇合、环、孤立点、多连通分量、画板边界、确定性与补丁省略

## 2. 排版浮层

- [x] 2.1 `MultiLayoutPopover` 增加可选流向分组
- [x] 2.2 `SelectionToolbar` 接收 `flowConnectors` 并提交一条位置事务
- [x] 2.3 `App.tsx` 只在工具条挂载处传入两端都在选区内的连线

## 3. 规格

- [x] 3.1 OpenSpec change `add-flow-aware-arrange` 通过严格校验

## 评审回归

- [x] 4.1 用显式栈拆环，按原中心整组平移，验证深链、分数坐标、四向扩张与一次撤销。

- [x] 4.2 验证流向排版继承面板避让和 Shift 连续操作，并走统一的提交后适配。
- [x] 4.3 验证 #337 的横纵向长链可读性、邻接顺序、避让标题、重复排版和撤销。
- [x] 4.4 工具条尺寸复测时保留仍可访问的流向面板，验证初始 ResizeObserver 回调与连续操作。
