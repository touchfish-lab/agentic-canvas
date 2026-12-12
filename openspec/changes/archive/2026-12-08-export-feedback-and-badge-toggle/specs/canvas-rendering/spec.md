## ADDED Requirements

### Requirement: 导出内容默认移除归因角标且可选保留

画布导出工具在序列化画布 SVG（供独立 `.svg` 文件与经图像解码生成的 `.png` 位图共用）时必须（MUST）默认移除元素上的归因角标（`data-role="attribution-badge"`，含「我 / AI」标记与归因描边），且不得（MUST NOT）改动连线、文字与图形的几何位置；调用方显式要求保留时必须（MUST）原样保留归因角标，使导出结果与画布当前呈现一致；PNG 生成失败时导出工具不得（MUST NOT）静默回落为不下载，必须（MUST）返回带原因的失败结果。

#### Scenario: 开关关闭时导出不含归因角标且几何位置不变

- **WHEN** 画布元素带有归因角标，并以默认（不保留角标）的方式导出 SVG 与 PNG
- **THEN** 导出的 SVG 中不含 `data-role="attribution-badge"`，每个元素分组内图形与文字标签的坐标、尺寸与保留角标时逐项一致，PNG 位图中角标所在区域不出现角标配色

#### Scenario: 开关打开时导出保留归因角标

- **WHEN** 以保留归因角标的方式导出 SVG 与 PNG
- **THEN** 导出的 SVG 在每个带归因的元素分组内包含 `data-role="attribution-badge"`，与画布当前呈现一致

#### Scenario: PNG 生成失败时返回原因且不产生下载

- **WHEN** 浏览器无法创建图像画布或无法解码画布图像时触发导出 PNG
- **THEN** 导出函数返回失败结果并给出面向用户的原因，不触发任何文件下载

### Requirement: 深色主题下导出背景与画布一致

在深色主题下导出 SVG 与 PNG 时（无论是否保留归因角标），导出内容的背景必须（MUST）与画布当前背景一致，不得（MUST NOT）变成白底或透明底。

#### Scenario: 深色主题下导出的 SVG 与 PNG 背景等于画布背景色

- **WHEN** 用户切换到深色主题预设后分别导出 SVG 与 PNG
- **THEN** SVG 中画布背景矩形的填充色等于该预设的画布背景色，PNG 左上角像素颜色与该背景色一致
