# editorial-poster Specification

## Purpose

定义 editorial-poster 海报模板契约:真实照片全幅铺底,深色遮罩上叠加眉题、超大标题、副标题与要点等版式;无照片时用深色氛围底,不显示占位卡。远程照片经同源 /api/image 代理加载(校验 URL、DNS 私网、重定向与图片大小)以规避防盗链/CORS;无授权图时生成无图草稿并如实标注。

## Requirements

### Requirement: 全幅编辑海报

系统必须（MUST）提供 `editorial-poster` 模板：真实照片全幅铺底，深色遮罩上叠加眉题、超大标题、副标题、徽标、要点、数据和落款；没有照片时使用深色氛围底，不得显示“等待图片/产品主图”占位卡。

#### Scenario: 赛事照片海报

- **WHEN** create_scene 收到 editorial-poster + web_search.images[0].url
- **THEN** 图片以 cover 方式铺满 1120×720 主视觉区，标题和要点压在图上层，场景可重排

### Requirement: 图片同源代理

系统必须（MUST）通过同源 `/api/image` 代理加载远程海报照片,避免新闻站防盗链/CORS 导致画布空白;代理必须校验 URL、DNS 私网、重定向与图片大小。

#### Scenario: 防盗链图片

- **WHEN** 海报照片来自新闻站,浏览器直接请求被拒
- **THEN** 画布通过 /api/image 同源代理加载并显示照片

#### Scenario: 没有可验证照片
- **WHEN** web_search 没有返回匹配现场图
- **THEN** create_scene 仍生成无图排版草稿，footer 标注“暂无授权现场图”，不伪造照片
