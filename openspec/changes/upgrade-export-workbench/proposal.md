## Why

顶栏「导出」菜单只有三个盲点下载按钮（issue #294）：

1. **导出前看不到结果**：无法确认取景、留白和背景，只能下载后再打开文件检查。
2. **只有完整画板取景**：画布扩张后，沿用固定 1200×800 估算会导致预览标注的输出尺寸不准确，小范围内容也会带着大片空白；不能只导出选中元素，也没有透明背景，倍率固定 2x，不能一键复制 PNG 去粘贴。

## What Changes

- 导出菜单在传入工作台设置时，顶部展示**实时预览**与输出像素尺寸，并提供取景（完整画板 / 自适应内容 / 仅选中）、背景（跟随主题 / 纯白 / 透明）、倍率（1x / 2x / 3x）与「复制 PNG」。
- 默认设置（完整画板、跟随主题、2x）换算后的导出参数与升级前一致，SVG / PNG 内容保持既有行为；不传 `layout` 时仍是纯按钮菜单。
- 完整画板跟随四向扩张的画布表面。内容与选区取景覆盖整张画布上实际绕行的路径及其近景标签背景。未选中的障碍物参与避让，导出时依然过滤（#330）。预览、下载、复制共享取景规则，失效选区回落到当前完整画板。
- 在白底与透明背景下增强直接落在画布上的浅色文字，保留实底节点的配色。
- 预览和 PNG 栅格化通过 `pngDimensions` 统一像素尺寸，最长边限制为 8192px。复制 PNG 遇到编码超时或剪贴板拒绝时给出失败提示。
- 偏好写入 `ac::app::export-layout::v1`，损坏字段逐项回落默认值。
- 既有 `export-popover`、`export-svg-btn`、`export-png-btn`、`export-json-btn`、归因角标开关与开发者分组 testid 不变。不改 JSON / 故障复现包格式，不改 `src/shared/`。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `workbench-ui`: 导出菜单升级为所见即所得导出工作台，支持实时预览、取景范围、背景、倍率与复制 PNG。
- `canvas-rendering`：限定深色背景一致性适用于默认跟随主题，显式换底优先。

## Impact

- `src/canvas/export.ts`、`src/app/exportPreference.ts`、`src/app/ui/ExportPopover.tsx`
- 新增 `src/app/styles/export-workbench.css`（组件内引入，不改 `main.tsx`）
- `src/app/App.tsx`：为预览、下载、复制提供统一参数，命令面板不再固定显示 2x
- 测试覆盖 `src/canvas/__tests__/export-workbench.test.ts`、`src/app/__tests__/export-feedback-and-badge-toggle.test.tsx` 与 `e2e/specs/export-workbench.spec.ts`
