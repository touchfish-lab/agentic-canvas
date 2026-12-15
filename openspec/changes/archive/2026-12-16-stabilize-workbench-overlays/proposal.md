## Why
#272 消除切换节点时的重复入场和浮层遮挡，保证键盘焦点安全。

## What Changes
- 从一个选区切换到另一个时，复用工具栏并关闭旧菜单。
- 悬停左侧工具时，提示向右偏移 10px。
- 展示回执时，按实测宽高避让顶部工具条和抽屉。
- 打开和关闭嵌套浮层时，焦点受最上层约束并能恢复，拖动调宽时停用过渡。
- 按压可用按钮时，轻微缩放且禁用按钮使用不可用光标。

## Capabilities
### New Capabilities
- `stabilize-workbench-overlays`: 消除切换节点时的重复入场和浮层遮挡，保证键盘焦点安全。
### Modified Capabilities

## Impact


- **要新增或修改的文件 / 模块 / 接口**：
  - `src/components/ui/button.tsx`、`tabs.tsx`、`tooltip.tsx`、`popover.tsx`、`dialog.tsx`
  - `src/app/ui/WorkbenchShell.tsx`
  - `src/app/ui/SelectionToolbar.tsx`
  - `src/app/ui/FloatingToolbar.tsx`
  - `src/app/ui/ChangeReceipt.tsx`、`src/app/ui/changeReceiptPlacement.ts`
  - `src/app/ui/CommandPalette.tsx`、`ConfirmDialog.tsx`、`ShortcutsHelp.tsx`、`MermaidStudioModal.tsx`、`SceneEditor.tsx`、`SettingsDrawer.tsx`
  - `src/app/styles/change-receipt.css`、`src/app/styles/mermaid-studio.css`、`src/app/styles/smart-arrange.css`
  - 对应单测文件：`src/components/ui/__tests__/*`、`src/app/ui/__tests__/*` 及独立 OpenSpec change 工件。
- **明确不做（non-goals）**：
  - 不修改 `src/shared/` 公共类型；
  - 不修改 `src/app/App.tsx`、`src/canvas/*`、`src/agent/panel/*`，也不修改 `src/app/styles.css`、`src/app/styles/workbench.css`、`src/app/styles/themes.css`（组件过渡通过 Tailwind v4 原语类名或本 Issue 所属的 3 个模块 CSS 承载）。
