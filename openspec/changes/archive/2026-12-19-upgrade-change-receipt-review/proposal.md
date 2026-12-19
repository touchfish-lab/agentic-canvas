## Why

当底部停靠指令栏（`command-bar-docked`）或专注模式展开且本轮改动包围盒贴近舞台下边缘时，`ChangeReceipt` 原地回执胶囊因底部避让净空不足（`BOTTOM_CLEARANCE = 88` 小于停靠栏高度）与叠放层级偏低（`.workbench-slot-change-receipt` 的 `z-index: 25` 低于指令栏 `30 / 36`）而被完全遮挡，导致用户无法点击「撤回此轮」（issue `#235`）。同时，用户若只想快速确认 AI 具体新增、修改、删除了哪几处画布元素，必须点击「详情」被迫打开右侧整栏抽屉并挤占画布视口（issue `#238`）。

## What Changes

- 提升 `.workbench-slot-change-receipt` 层级至 `z-index: 37`（高于底部停靠指令栏与工具栏、低于顶栏与模态层），并将 `computeChangeReceiptPlacement` 的默认底部避让净空提升至 `192px`，同时支持传入动态面板高度/避让参数，彻底消除底部遮挡。
- 在 `ChangeReceipt` 胶囊内新增「审阅」内联展开开关（`data-testid="change-receipt-review-toggle"`）与显式关闭按钮（`data-testid="change-receipt-dismiss"`），无需展开右侧抽屉即可在画布原地查看按「新增 / 修改 / 删除」分组的人类可读改动清单。
- 支持审阅条目悬停画布聚光（复用瞬态高亮与回执发光层，绝不暴露原始元素 ID）与点击平滑居中定位（存活元素选中并居中，已删除元素平移至原位删除包围盒），同时完整保留「撤回此轮」与「详情」（展开右侧对话与审计抽屉）既有交互契约。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `agent-panel`: 升级原地改动回执的防遮挡避让计算、内联分组审阅清单与画布聚光/平移联动。

## Impact

- `src/app/ui/changeReceiptPlacement.ts`
- `src/app/ui/ChangeReceipt.tsx`
- `src/app/styles/change-receipt.css`、`src/app/styles/workbench.css`、`src/app/main.tsx`
- `src/app/App.tsx`
- `src/app/ui/__tests__/ChangeReceipt.test.tsx`
