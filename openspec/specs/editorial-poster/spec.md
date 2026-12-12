# editorial-poster Specification

## Purpose

定义 editorial-poster 海报模板契约:真实照片全幅铺底,深色遮罩上叠加眉题、超大标题、副标题与要点等版式;无照片时用深色氛围底,不显示占位卡。远程照片经同源 /api/image 代理加载(校验 URL、DNS 私网、重定向与图片大小)以规避防盗链/CORS;无授权图时生成无图草稿并如实标注。

## Requirements

### Requirement: 图片同源代理

系统必须（MUST）通过同源 `/api/image` 代理加载远程图片，避免外部站点防盗链/CORS 导致画布空白；代理必须校验 URL、DNS 私网、重定向与图片大小。

#### Scenario: 防盗链图片

- **WHEN** 画布或时间线中的远程图片来自存在防盗链的站点，浏览器直接请求被拒
- **THEN** 画布通过 /api/image 同源代理加载并显示图片

#### Scenario: 没有可验证照片
- **WHEN** web_search 没有返回匹配图片
- **THEN** 不伪造或注入未授权图片 URL，时间线等结构化模板仍可生成无图版本
