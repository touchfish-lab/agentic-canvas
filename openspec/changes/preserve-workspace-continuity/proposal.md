## Why
#270 维持视口空间感和用户跨面板的编辑状态。

## What Changes
- 离散定位时，启用短时平滑过渡，滚轮和减弱动态效果可中断。
- 平移后点击缩放时，保持可见区域中心并限制抓手边界。
- 舞台启用时，同步测量布局并将调宽操作按帧合并。
- 切换模型和画布时，分别保留草稿和侧栏状态，深色首帧匹配偏好。
- 用户撤销或切换输入区时，清理失效回执或恢复光标，越界节点在小地图可见。

## Capabilities
### New Capabilities
- `preserve-workspace-continuity`: 维持视口空间感和用户跨面板的编辑状态。
### Modified Capabilities

## Impact


- **要新增或修改的文件 / 模块 / 接口**：
  - `src/app/App.tsx`
  - `src/app/ui/Minimap.tsx`
  - `index.html`
  - 对应单测文件：`src/app/__tests__/*` 及独立 OpenSpec change 工件。
- **明确不做（non-goals）**：
  - 不修改 `src/shared/` 公共类型；不新增业务功能；
  - 不修改 `src/canvas/*`、`src/agent/panel/*`、`src/components/ui/*` 或 `src/app/styles*.css`（`.canvas-frame.is-smooth-zoom` 已存在于 `styles.css:860–862`，直接复用该类名即可）。
