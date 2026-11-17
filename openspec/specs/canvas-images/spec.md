# canvas-images Specification

## Purpose
图片元素的表示与海报中的图片使用。本规格约束 `ImageElement` 的最小字段(非空 `src`、位置/尺寸、`fit`)与 SVG 渲染方式,以及 `product-poster` 在有图/无图时的主视觉与占位行为;不定义图片抓取、缓存与跨域代理(属服务端 image-proxy / image-generation 能力)。

## Requirements

### Requirement: ImageElement

画布必须（MUST）支持 `type: 'image'` 元素，包含非空 `src`、位置/尺寸与 `fit`；SVG 渲染必须（MUST）使用 `<image>`，不得把图片 URL 当文本。

#### Scenario: 渲染产品图
- **WHEN** 文档包含 image 元素
- **THEN** 画布渲染 `<image href=...>`，cover/contain 由 style.fit 决定

### Requirement: 图片海报

`product-poster` 必须（MUST）把产品图作为主视觉，并把价格、卖点、参数分区排布；缺图时必须（MUST）显示占位而不是空白。

#### Scenario: 无图片
- **WHEN** poster 未提供 image
- **THEN** 主视觉区显示“产品主图”占位，不产生空引用
