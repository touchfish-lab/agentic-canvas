## Why
#273 保证八套主题的徽章可读性、键盘可达性和窄屏可操作性。

## What Changes
- 八套主题显示 AI 徽章时，文字对比度至少 4.5:1，正文最小 12px。
- 用户启用减弱动态效果时，停止循环动画和位移过渡。
- 用键盘聚焦搜索时，焦点环可见且禁用清空按钮不响应悬停。
- 折叠侧栏或筛选无结果时，仍能搜索并看到准确空状态，窄屏抽屉覆盖指令栏。

## Capabilities
### New Capabilities
- `polish-theme-accessibility`: 保证八套主题的徽章可读性、键盘可达性和窄屏可操作性。
### Modified Capabilities

## Impact


- **要新增或修改的文件 / 模块 / 接口**：
  - `src/app/styles.css`
  - `src/app/styles/workbench.css`
  - `src/app/styles/themes.css`
  - `src/app/ui/Sidebar.tsx`
  - `src/app/ui/WorkspaceTopbar.tsx`
  - `src/app/ui/Inspector.tsx`
  - `src/app/ui/AuditTimeline.tsx`
  - 对应单测文件：`src/app/__tests__/dark-theme-contrast-parity.test.ts`、`src/app/__tests__/sidebar-canvas-list.test.tsx` 等及独立 OpenSpec change 工件。
- **明确不做（non-goals）**：
  - 不修改 `src/shared/` 公共类型；不改动 8 套主题预设既定色板主基调；
  - 不修改 `src/app/App.tsx`、`src/canvas/*`、`src/agent/panel/*` 或 `src/components/ui/*`。
