## Context

导出菜单受既有工作台规格约束：默认只呈现 SVG / PNG / JSON 三个常规项，故障复现包留在默认收起的「开发者」分组；「包含归因角标」默认关闭并持久化；四种导出成功或失败都必须给出轻提示。E2E 与单测依赖 `export-popover`、`export-svg-btn`、`export-png-btn`、`export-json-btn` 与开发者分组的 testid。

## Goals / Non-Goals

- **Goals**：导出前能看到预览和输出尺寸，并能选择取景、背景与倍率；默认选项下结果与升级前一致。
- **Non-Goals**：
  - 不改 JSON 与故障复现包的格式和入口。
  - 不改 `src/shared/`，不新增依赖。
  - 不自动改写用户未选择的选项；「仅选中」在没有选中时禁用，实际导出回落完整画板。

## Decisions

1. **默认参数省略即旧行为**：`resolveExportOptions` 在完整画板、跟随主题、2x 时不传入 `region` / `background` / `scale`，序列化走原路径，输出与升级前字节级一致。
2. **画板与选区**。App 的 `resolveLayoutOptions` 将同一份文档、选区、角标开关及 `canvasSurface` 传给 `resolveExportOptions`，供预览、下载和复制使用。完整画板沿用原 SVG 的 viewBox 与宽高，预览从画布表面读取宽高。空内容回落到表面矩形，保留负原点。只选连线或选区失效时按完整画板输出，不覆盖用户偏好。
3. **内容包围盒**。`computeExportRegion` 计入非连线节点的矩形。选中场景时纳入其子元素，选区只带两端均入选的连线。对纳入的每条连线，用原始 `document.elements` 调用 `routeEdge`，再以 `resolveConnectorPath` 取得路径包围盒与避让后的标签落点，用 `connectorLabelBox` 计算近景背景范围。选区过滤只决定输出哪些元素，重算路径时保留未选中的障碍物和其他连线，使取景与克隆的 SVG 一致。四边默认各加 32px 并向外取整，单边至少 64px。
4. **换底与文字**。跟随主题保留底色与网格。纯白和透明均移除网格，前者铺白底，后者移除背景矩形且 PNG 不填底色。仅在导出副本中处理无实底的 `element-label`。与白色对比度低于 4.5:1 的文字在白底改用 `#1e293b`，透明底保留原色并加深色阴影。实底节点与连线标签不变。
5. **输出像素**。预览文案与下载、复制调用的栅格化函数共用 `pngDimensions`。`clampPngScale` 取请求倍率和 8192 除以最长边两者中的较小值，宽高乘实际倍率后四舍五入，最小为 1px。倍率受限时提示用户，按钮不再承诺原倍率。
6. **复制反馈**。`copyCanvasPngToClipboard` 复用 PNG 渲染器。`toBlob` 抛错、返回空值或 10 秒未回调时报告生成失败。浏览器不支持或拒绝剪贴板写入时分别提示原因。
7. **样式接入**。`export-workbench.css` 由 `ExportPopover` 引入，只作用于带 `.export-workbench` 的浮层。

## Risks / Trade-offs

- **预览依赖画布 DOM**：非画布视图拿不到 SVG 时预览区显示「切回画布视图后可预览」，下载按钮仍可用。
- **超大画布降倍率**：用户选 3x 时实际倍率可能更低，尺寸文案会说明，避免生成无法解码的 PNG。
