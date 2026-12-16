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

- [x] 4.1 验证完整画板和空内容回落使用扩张后的表面，保留负原点。只选连线时禁用仅选中并按完整画板输出。
- [x] 4.2 验证选中两端时取景含真实连线路径与长标签，只选一端时排除该连线。
- [x] 4.3 验证白底深色字和透明底阴影，保留实底节点文字与原 SVG。
- [x] 4.4 验证 `pngDimensions` 对极长画布降倍率，真机对比预览尺寸与下载 PNG 文件头，最长边不超过 8192px。
- [x] 4.5 验证工作台切换倍率、背景后刷新预览并记住设置。
- [x] 4.6 验证复制 PNG 成功、环境不支持、拒绝写入和编码超时的反馈。

## 5. 与主分支绕行连线联合验收（#330）

- [x] 5.1 用三张卡片和纵向长标签复现自适应内容及仅选中裁切，覆盖选区外障碍物。
- [x] 5.2 沿用原图路由、标签落点和背景框，保留整板、空画布及选区过滤语义。
- [x] 5.3 Chromium 对比画布、预览、下载 SVG 和 PNG，验证四边留白及未选中卡片过滤。

与 main `c33f5bc` 联合验证。Chromium 在修复前对两种取景均测得标签左侧截去 216px，修复后均至少留白 32px。导出和绕行专项 49 个单测、12 个 Chromium 用例通过。全量单测 1901 通过、1 跳过，Chromium 259 通过。
- [x] 5.4 验证深色主题下显式换底与切回跟随主题，分别读取 SVG 背景和 PNG 像素。
