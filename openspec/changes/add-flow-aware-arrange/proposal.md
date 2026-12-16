## Why

多选智能排版目前只有成行、成列和紧凑网格（issue #295），完全不看连线方向。整理流程图后经常上下游颠倒、连线交叉，用户只能再手工挪开。

## What Changes

- 针对 #337 的可读性目标，超长单链按首段流向折行或折列，保持相邻节点的连接顺序。

- 多选排版浮层新增「流向排版」：横向 LR / 纵向 TB。按选区内连线的有向拓扑分层，环路安全，并用重心法减少交叉。
- 结果围绕原选区包围盒中心舒展，层间距与层内间距固定，整次操作仍是一条可撤销事务。
- 选区内没有连线时两个按钮禁用，并提示「选区内需要有连线」。既有对齐、等距、统一尺寸和紧凑整理不变。
- 不改 `arrange_elements` 工具协议，不改 `src/shared/`。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `element-arrangement`: 多选排版新增按连线流向的分层排布。

## Impact

- 新增 `src/canvas/layout/dagArrange.ts`
- `src/app/ui/MultiLayoutPopover.tsx`、`src/app/ui/SelectionToolbar.tsx`
- `src/app/App.tsx`：只在 `<SelectionToolbar>` 挂载处传入两端都在选区内的连线

联调范围包含验证流向排版继承面板避让和 Shift 连续操作，并走统一的提交后适配。
