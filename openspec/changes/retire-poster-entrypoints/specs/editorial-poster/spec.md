## REMOVED Requirements

### Requirement: 全幅编辑海报
**Reason**: 按 #194 决策下线海报场景的界面与工具入口，产品主轴聚焦于逻辑与架构推演；排版引擎代码（`src/canvas/layout/editorialPoster.ts`、`productPoster.ts`）保留备用。
**Migration**: 模型请求海报时不再通过 `create_scene` 或 `reflow_scene` 生成海报模板，可提示用户改用时间线、对比表或思维导图等结构化模板。

## MODIFIED Requirements

### Requirement: 图片同源代理

系统必须（MUST）通过同源 `/api/image` 代理加载远程图片，避免外部站点防盗链/CORS 导致画布空白；代理必须校验 URL、DNS 私网、重定向与图片大小。

#### Scenario: 防盗链图片

- **WHEN** 画布或时间线中的远程图片来自存在防盗链的站点，浏览器直接请求被拒
- **THEN** 画布通过 /api/image 同源代理加载并显示图片

#### Scenario: 没有可验证照片
- **WHEN** web_search 没有返回匹配图片
- **THEN** 不伪造或注入未授权图片 URL，时间线等结构化模板仍可生成无图版本
