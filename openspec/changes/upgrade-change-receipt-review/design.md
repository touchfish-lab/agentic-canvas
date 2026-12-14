## Context

`ChangeReceipt` 在 `#193` 引入后承担了自动应用模式下「不打断创作流确认并撤回 AI 改动」的核心职责。但在收起右侧抽屉（或专注模式）使用底部停靠指令栏 `command-bar-docked`（高度约 `170px`、`z-index: 30~36`）时：
1. `.workspace-body` 与 `.canvas-stage` 未创建独立层叠上下文，`.workbench-slot-change-receipt`（`z-index: 25`）与 `.workbench-slot-command-bar` 同处根层叠上下文，且 `BOTTOM_CLEARANCE = 88` 远小于停靠指令栏高度，导致改动落在中下部时胶囊直接钻入输入框下方（`#235`）。
2. `ChangeReceipt` 仅展示总数 `AI 改了 N 处`，缺少原地轻量审阅能力；且被删除元素在 `App.tsx` 中仅保存了 `preTurnElementsRef` 的元素字典，缺少完整前态 `CanvasDocument` 来通过 `describeElements` 生成无 ID 的人类可读名称。

## Goals / Non-Goals

- **Goals**：
  - 彻底修复底部停靠指令栏与浮动工具栏对 `ChangeReceipt` 的遮挡，确保胶囊与展开后的审阅卡片始终完整可见、可点击。
  - 提供原地内联「新增 / 修改 / 删除」分组审阅卡片，支持悬停画布聚光与点击精准平移定位。
  - 严格遵守文案净化与对比度红线：零原始元素 ID（`el-id-...`），所有可见字号 `>= 12px`，浅色/深色 8 套主题对比度达标。
- **Non-Goals**：
  - 不修改 `src/shared/` 公共类型与事务存储协议。
  - 不改变既有 `change-receipt-revert` 与 `change-receipt-details`（打开右侧抽屉并定位轮次）按钮语义及选择器。

## Decisions

1. **叠放层级与自适应上下展开**：
   - `.workbench-slot-change-receipt` 设为 `z-index: 37`（高于 `.workbench-slot-command-bar` 的 `30/36`，低于 `.topbar` 的 `40` 与各类弹层 `80..400`）。
   - `computeChangeReceiptPlacement` 默认 `BOTTOM_CLEARANCE` 提升至 `192`，并新增可选第 4 参数 `options?: { bottomClearance?: number; panelHeight?: number }`（保持三参数签名与返回值完全向后兼容）；同时导出辅助判定函数，使展开的审阅面板在靠近舞台下半区时自动向上弹出（`is-drop-up`），避免超出底部可视区。
2. **前态文档快照生成零 ID 可读标签**：
   - `App.tsx` 将 `preTurnElementsRef` 升级为 `preTurnDocumentRef`（保存轮次开始前的完整 `CanvasDocument`）：新增与修改条目基于当前 `store.getDocument()` 调用 `describeElements` 生成可读名称，删除条目基于前态 `CanvasDocument` 调用 `describeElements` 生成可读名称（连线删除亦纳入审阅清单并标注可读名称）。
3. **审阅悬停聚光与点击定位**：
   - 悬停存活元素条目时触发 `setTransientHighlight` 在画布上即时聚光；悬停删除条目或展开审阅期间可激活回执描边发光预览，离开列表时自动清除瞬态高亮。
   - 点击存活元素条目调用 `focusElements([id])` 选中并平滑居中；点击已删除元素条目且存在 `deletedBox` 时仅通过 `centerViewportOnBox` 平移视口至原位删除区域，绝不向 `store.setSelection` 写入已不存在的 ID。

## Risks / Trade-offs

- **展开面板与画布点击收起的协同**：`ChangeReceipt` 根容器保持 `onPointerDown={(e) => e.stopPropagation()}`，用户在胶囊内切换「审阅」、悬停或点击审阅条目时不会误触发 `.canvas-stage` 的 `onPointerDownCapture` 收起回执；点击画布空白或元素、发起新指令、点击「撤回此轮」或显式点击 `×` 关闭按钮时立即收起并清理瞬态高亮。
