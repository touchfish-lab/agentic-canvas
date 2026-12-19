## 1. OpenSpec 与定位避让升级

- [x] 1.1 创建并校验 `upgrade-change-receipt-review` OpenSpec 变更工件
- [x] 1.2 升级 `changeReceiptPlacement.ts` 底部避让净空（`192px`）、审阅条目类型与面板展开方向判定，并提升 `.workbench-slot-change-receipt` 层级至 `z-index: 37`

## 2. 原地分组审阅面板与画布联动

- [x] 2.1 升级 `ChangeReceipt.tsx` 与 `change-receipt.css`，支持「审阅」内联分组面板（新增 / 修改 / 删除）、条目悬停聚光、点击定位与显式关闭按钮
- [x] 2.2 在 `App.tsx` 中通过前态 `CanvasDocument` 与 `describeElements` 生成零 ID 可读改动条目，接入悬停瞬态高亮与存活/已删元素视口居中联动

## 3. 测试验证与前后对照截图

- [x] 3.1 补充 `ChangeReceipt.test.tsx` 防遮挡定位、内联分组审阅、悬停聚光与点击定位单元/集成测试，通过全部本地质量门禁并采集浅色/深色前后对照截图
