## ADDED Requirements

### Requirement: 原地改动回执防遮挡与内联分组审阅闭环

`ChangeReceipt`（`data-testid="change-receipt"`）必须（MUST）在底部停靠指令栏（`command-bar-docked`）或右侧协作抽屉展开/收起的所有布局态下保持不被遮挡且完整可交互；胶囊必须（MUST）在保留「AI 改了 N 处」、「撤回此轮」（`data-testid="change-receipt-revert"`）与「详情」（`data-testid="change-receipt-details"`）的基础上，提供原地内联「审阅」展开开关（`data-testid="change-receipt-review-toggle"`）与关闭按钮（`data-testid="change-receipt-dismiss"`）。展开审阅面板（`data-testid="change-receipt-review-panel"`）后，必须（MUST）按「新增 / 修改 / 删除」分组展示本轮受影响元素的人类可读名称（严禁暴露内部元素 ID），支持悬停条目触发画布聚光高亮、点击条目平滑定位到对应元素或原位被删区域。

#### Scenario: 底部停靠指令栏展开时回执胶囊避让可见且可一键撤回

- **WHEN** 右侧抽屉收起、底部停靠指令栏可见，且 AI 在靠近舞台底部的区域完成建图或改写
- **THEN** `ChangeReceipt` 胶囊定位在底部停靠指令栏上方的安全可视区域内且叠放层级高于停靠指令栏，「撤回此轮」、「审阅」与「详情」按钮均不被遮挡且可直接点击生效

#### Scenario: 原地展开分组审阅清单并与画布聚光和定位联动

- **WHEN** 一轮包含新增、修改或删除操作的 AI 指令完成后，用户点击回执胶囊上的 `change-receipt-review-toggle`
- **THEN** 不展开右侧抽屉即可在胶囊旁展开分组审阅面板，按「新增 / 修改 / 删除」展示人类可读元素名称（不含 `el-id-` 等原始 ID）；悬停存活元素条目时画布对应元素显示瞬态高亮，点击存活元素条目时选中并平滑居中该元素，点击已删除元素条目时平移视口至原位删除区域且不选中无效 ID
