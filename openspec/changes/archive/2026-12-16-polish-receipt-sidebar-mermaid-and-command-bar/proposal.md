## Why

#287 · 真实探索测试暴露出 4 处工作台交互与视觉细节缺陷：
1. 改动回执「审阅」面板的 `新增 / 修改 / 删除` 统计胶囊仅静态展示不能点击筛选；点「详情」跳转右侧抽屉后只滚动不自动展开目标轮次；窄抽屉下 `已撤回` 徽标换行折断。
2. 左侧导航折叠后 `Sidebar.tsx` 用 `!collapsed` 隐藏了全局搜索按钮（尽管 CSS 已具备 `.sidebar.is-collapsed .sidebar-search-btn` 图标化样式）。
3. Mermaid 双向工作台预览 SVG 缺少 `max-height: 100%; height: 100%` 限制导致长图垂直被裁，且深色主题连线偏暗。
4. 底部单行停靠态指令输入框在窄视口出现多余微型纵向滚动条。

## What Changes

- `ChangeReceipt.tsx` & `change-receipt.css`：将审阅统计胶囊升级为可切换筛选的 `<button aria-pressed>`，点击筛选对应分类、再点恢复全部。
- `ExecutionLog.tsx`、`AgentPanel.tsx`、`workbench.css`：`EpisodeExecutionGroup` 接收 `focusNonce` 响应「详情」自动展开并短时高亮；`exec-reverted-badge` 增加 `white-space: nowrap; flex-shrink: 0`。
- `Sidebar.tsx`：折叠态保留图标化 `.sidebar-search-btn`（带 `aria-label` 与快捷键提示）。
- `MermaidStudioModal.tsx` & `mermaid-studio.css`：约束预览 SVG 自适应容器高度并提升深色主题连线与箭头对比度。
- `workbench.css`：单行停靠态 `.command-bar-input:not(.is-multiline)` 设为 `overflow-y: hidden`。

## Capabilities

### Modified Capabilities
- workbench-ui: 改动回执交互筛选与详情自动展开、折叠侧栏保留搜索、Mermaid 预览适配与单行指令框滚动条清理

## Impact

- 涉及文件：`src/app/ui/ChangeReceipt.tsx`、`src/app/styles/change-receipt.css`、`src/agent/panel/ExecutionLog.tsx`、`src/agent/panel/AgentPanel.tsx`、`src/app/ui/Sidebar.tsx`、`src/app/ui/MermaidStudioModal.tsx`、`src/app/styles/mermaid-studio.css`、`src/app/styles/workbench.css` 及对应单测。
- 不改动 `src/shared/` 公共类型。
