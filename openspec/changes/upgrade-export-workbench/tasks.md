## 1. 规格与导出参数

- [x] 1.1 创建并严格校验 `upgrade-export-workbench` OpenSpec 变更工件
- [x] 1.2 `src/canvas/export.ts` 增加可选 `region` / `background` / `onlyElementIds`，以及 `computeExportRegion`、`clampPngScale`、`copyCanvasPngToClipboard`
- [x] 1.3 `src/app/exportPreference.ts` 持久化取景、背景与倍率，缺省与损坏值回落为完整画板 / 跟随主题 / 2x

## 2. 导出工作台

- [x] 2.1 `ExportPopover` 在传入 `layout` 时展示预览、输出尺寸、分段设置与「复制 PNG」；不传时保持原菜单
- [x] 2.2 新增 `src/app/styles/export-workbench.css`（组件内引入）
- [x] 2.3 `App.tsx` 在导出处理函数与 `<ExportPopover>` 挂载处接入选项

## 3. 测试

- [x] 3.1 新增 `src/canvas/__tests__/export-workbench.test.ts`（取景、背景、仅选中、降倍率、偏好回落、剪贴板不支持）

## 评审回归

- [x] 4.1 统一预览与输出边界、背景及实际倍率，验证复制超时和工作台交互。
