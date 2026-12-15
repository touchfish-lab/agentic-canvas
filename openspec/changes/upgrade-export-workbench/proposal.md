## Why

顶栏「导出」菜单只有三个盲点下载按钮（issue #294）：

1. **导出前看不到结果**：无法确认取景、留白和背景，只能下载后再打开文件检查。
2. **取景固定为 1200×800 画板**：画板外的元素被直接裁掉，内容很小的画布则带着大片空白；不能只导出选中元素，也没有透明背景，倍率固定 2x，不能一键复制 PNG 去粘贴。

## What Changes

- 导出菜单在传入工作台设置时，顶部展示**实时预览**与输出像素尺寸，并提供取景（完整画板 / 自适应内容 / 仅选中）、背景（跟随主题 / 纯白 / 透明）、倍率（1x / 2x / 3x）与「复制 PNG」。
- 默认设置（完整画板、跟随主题、2x）换算后的导出参数与升级前一致，SVG / PNG 内容保持既有行为；不传 `layout` 时仍是纯按钮菜单。
- 新增 `computeExportRegion`、`clampPngScale`（单边不超过 8192px）与 `copyCanvasPngToClipboard`；偏好写入 `ac::app::export-layout::v1`，损坏字段逐项回落默认值。
- 既有 `export-popover`、`export-svg-btn`、`export-png-btn`、`export-json-btn`、归因角标开关与开发者分组 testid 不变。不改 JSON / 故障复现包格式，不改 `src/shared/`。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `workbench-ui`: 导出菜单升级为所见即所得导出工作台，支持实时预览、取景范围、背景、倍率与复制 PNG。

## Impact

- `src/canvas/export.ts`、`src/app/exportPreference.ts`、`src/app/ui/ExportPopover.tsx`
- 新增 `src/app/styles/export-workbench.css`（组件内引入，不改 `main.tsx`）
- `src/app/App.tsx`：仅在导出处理函数与 `<ExportPopover>` 挂载处接入选项
- 测试：`src/canvas/__tests__/export-workbench.test.ts`
