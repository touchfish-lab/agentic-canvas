## Why

空白画布只有「流程图 · 架构图 · 思维导图」三个文字链接（issue #296）。没有预览，也没有审批、路线图、方案对比这类更常用的开局。`TemplatePreview` 已经写了，但页面上没用到。

## What Changes

- 模板行末尾增加「更多模板…」，打开带分类筛选和真实元素缩略图的画廊。
- 新增审批流程、季度路线图、技术选型对比三套蓝图。套用后体检不应立刻报问题。
- 既有三个内联模板的文案、坐标和 testid 不变。不改 `src/shared/`，也不改 Agent 的场景模板。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `workbench-ui`: 空白画布可以打开模板画廊，筛选并套用模板。

## Impact

- `src/app/templates.ts`、`src/app/ui/TemplatePreview.tsx`
- 新增 `src/app/ui/TemplateGalleryModal.tsx`、`src/app/styles/template-gallery.css`
- `src/agent/panel/CanvasCommandBar.tsx` 增加可选入口
- `src/app/App.tsx` 挂载画廊并复用 `handleUseTemplate`
- F2.15 纳入质量门禁，协作、验收文档与当前规格中的功能点总数同步为 70 项。
