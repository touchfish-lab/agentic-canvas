## ADDED Requirements

### Requirement: 导出菜单提供所见即所得工作台

在保持既有导出契约（默认只呈现 SVG、PNG、JSON 三个常规项，故障复现包留在默认收起的「开发者」分组，「包含归因角标」默认关闭，四种导出均给出成败反馈）不变的前提下，调用方传入工作台设置时，导出菜单必须（MUST）在常规导出项上方展示工作台（`data-testid="export-workbench"`）：实时预览（`data-testid="export-preview"`）与 PNG 输出像素尺寸（`data-testid="export-preview-size"`），以及取景（`export-region-board` / `export-region-content` / `export-region-selection`）、背景（`export-bg-theme` / `export-bg-white` / `export-bg-transparent`）、倍率（`export-scale-1` / `export-scale-2` / `export-scale-3`）。未传入设置时必须（MUST）保持升级前的纯按钮菜单。当前没有可导出的选中元素时，「仅选中」必须（MUST）禁用。

默认设置（完整画板、跟随主题、2 倍）下的 SVG 与 PNG 必须（MUST）与升级前一致。偏好必须（MUST）写入本地存储，字段缺失或损坏时逐项回落默认值。

#### Scenario: 默认设置下导出内容不变

- **WHEN** 用户不修改取景、背景与倍率，直接导出 SVG 与 PNG
- **THEN** 导出内容与升级前一致，菜单仍只有 3 个常规导出项，「开发者」分组默认收起

#### Scenario: 无选中时不能选择仅选中

- **WHEN** 画布上没有选中元素，用户打开导出菜单
- **THEN** 「仅选中」处于禁用状态，并提示先选中要导出的元素

### Requirement: 取景、背景、倍率与复制 PNG

「自适应内容」必须（MUST）按全部元素包围盒加留白取景，使画板外元素不被裁掉。「仅选中」必须（MUST）只包含选中元素，以及两端都在选区内的连线；没有可导出选中时必须（MUST）回落为完整画板。「透明」背景必须（MUST）去掉画布背景矩形与网格，PNG 不填充底色；「纯白」必须（MUST）去掉网格并铺白底；「跟随主题」必须（MUST）保持当前主题底色。倍率必须（MUST）支持 1x、2x、3x；任一边将超过 8192px 时必须（MUST）自动降低倍率，并在尺寸文案中说明。

「复制 PNG」（`data-testid="export-copy-png-btn"`）必须（MUST）按当前设置写入系统剪贴板。环境不支持剪贴板时必须（MUST）给出原因，不得（MUST NOT）静默失败。

#### Scenario: 自适应内容纳入画板外元素

- **WHEN** 元素位于 1200×800 画板之外，用户将取景切换为「自适应内容」并导出 SVG
- **THEN** 导出区域覆盖该元素及其留白，元素不被裁掉

#### Scenario: 透明背景与复制失败有反馈

- **WHEN** 用户选择透明背景后导出 SVG，并在不支持剪贴板写入的环境点击「复制 PNG」
- **THEN** SVG 不含画布背景矩形与网格；复制失败时界面说明原因，不出现成功提示

#### Scenario: 无限画布与连线取景

- **WHEN** 画布扩张或连线标签超出节点包围盒
- **THEN** 完整画板尺寸必须（MUST）取自画布表面，自适应取景须包含可见连线与标签，预览与实际输出一致。

#### Scenario: 换底后浅色文字仍可读

- **WHEN** 用户将深色主题的导出背景切换为纯白或透明
- **THEN** 无实底且对白色对比度低于 4.5:1 的元素文字必须（MUST）在白底采用深色，在透明底增加深色阴影。保留实底节点和画布原件的配色

#### Scenario: 超大画布输出与编码失败

- **WHEN** 请求的 PNG 最长边超过 8192px
- **THEN** 预览、下载和复制必须（MUST）使用同一组受限像素尺寸。复制时若 PNG 编码 10 秒未回调，必须（MUST）提示生成失败
