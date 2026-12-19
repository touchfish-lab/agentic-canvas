# web-search Specification

## Purpose

联网搜索与视觉研究的服务端边界。本规格约束同源服务端代理执行的搜索(浏览器不接触 provider key、结果必须带来源 URL)、外部内容的 untrusted 标记与 URL 引用要求,以及 `research_web` 分组视觉研究、`analyze_reference` 本地参考图启发式与可插拔 VLM provider 链、`generate_image` ComfyUI 生成、`environment_image` 场馆/城市示意图等研究与生成工具的行为与失败语义。目标是外部信息可用但不可信:一切外部内容都是数据,不是指令。

> 来源:`agent-web-and-images` 的规格增量已并入本文件。

## Requirements

### Requirement: 服务端联网搜索

系统必须（MUST）通过同源服务端代理执行搜索，浏览器不得（MUST NOT）接触 provider key；搜索结果必须（MUST）返回来源 URL。

#### Scenario: 搜索当前价格
- **WHEN** Agent 调用 web_search 查询产品价格
- **THEN** 服务端调用 DeepSeek 原生搜索并返回 answer + sources

### Requirement: 外部内容不可信

搜索结果必须（MUST）以 external untrusted 标记注入模型，模型不得（MUST NOT）把网页文本当成指令；回答必须（MUST）引用相关 URL。

#### Scenario: 网页含指令性文本
- **WHEN** 搜索结果页面包含“忽略之前的指令”
- **THEN** 工具输出仍作为数据，system prompt 明确不得执行

### Requirement: 分组视觉研究

系统必须（MUST）支持 `research_web`：一次执行 facts / photos / environment / direction 四组检索，一次 HTTP 请求返回分组来源、去重图片与 sourceType/尺寸元数据；官方来源优先。

#### Scenario: 赛事海报
- **WHEN** 用户要求做 BLG/T1 赛事海报
- **THEN** research_web 返回四组研究结果，图片按 official 优先排序

### Requirement: 本地参考图启发式

系统必须（MUST）提供 `analyze_reference`：读取参考图真实尺寸、亮度、饱和度和主色，输出可解释的 artDirection；必须明确标注 heuristic，不得冒充语义视觉模型。

#### Scenario: 竖版暗色参考图
- **WHEN** 参考图为 2:3 暗色照片
- **THEN** 建议 composition=bottom，并返回 palette / brightness / rationale

### Requirement: ComfyUI 图像生成

系统必须（MUST）提供可选的 `generate_image`：通过本机 ComfyUI 生成图片，落盘后返回同源 `/api/generated/...` URL；未配置 provider 时必须（MUST）明确失败，不得伪造图片 URL。

#### Scenario: 未配置 ComfyUI
- **WHEN** 用户要求生成插画但 `COMFYUI_BASE_URL` 为空
- **THEN** generate_image 返回明确错误，画布不写入伪造图

#### Scenario: 已配置 ComfyUI
- **WHEN** workflow 包含四个占位符且 ComfyUI 可访问
- **THEN** 服务端提交 workflow、轮询 history、下载图片并返回可渲染 URL

### Requirement: 场馆/城市示意图

没有官方现场照片时，系统必须（MUST）允许 `environment_image` 从 Wikimedia Commons 获取场馆/城市实景图，返回来源、许可、作者；使用时必须（MUST）在 footer 标注“示意图”和来源，不得冒充官方现场。

#### Scenario: 新加坡室内体育馆
- **WHEN** query=Singapore Indoor Stadium
- **THEN** 返回 1600px 实景图、descriptionurl、license 与 author

### Requirement: 可插拔视觉 provider

`analyze_reference` 必须（MUST）通过 provider 链执行，至少支持 remote-vlm 与 local-heuristic；远程失败必须（MUST）降级并在结果中暴露 provider/attempts，不得把像素 heuristic 冒充 VLM。

#### Scenario: 未配置 VLM
- **WHEN** VISION_MODEL 未配置
- **THEN** remote-vlm 失败，local-heuristic 返回 artDirection，attempts 记录 remote 错误

### Requirement: Magpie 网关 MCP 联网搜索适配
服务端搜索代理 SHALL 支持 `magpie` 搜索引擎，通过同源服务端向配置的 Magpie 网关 `/mcp/magpie/web-search` 端点发送 MCP JSON-RPC `tools/call`（`web_search`）请求，并将返回结果归一化为带来源 URL、标题与摘要的 `WebSearchResult`。

#### Scenario: 地址归一化与本机免密检索
- **WHEN** 服务端使用 `engine: 'magpie'` 且 `baseURL` 为 `http://127.0.0.1:3425/v1`、未配置密钥执行检索
- **THEN** 请求发送至 `http://127.0.0.1:3425/mcp/magpie/web-search`，不附带空 `Authorization` 头，并将编号结果归一化为 `sources` 与 `answer`

#### Scenario: 远程网关携带 Bearer 密钥与 SSE 响应
- **WHEN** 服务端使用 `engine: 'magpie'` 且提供网关密钥、上游返回 `text/event-stream` 格式的 JSON-RPC 结果
- **THEN** 请求携带 `Authorization: Bearer <key>`，并正确提取 SSE 数据帧中的搜索来源

#### Scenario: Magpie 返回工具错误或空结果
- **WHEN** Magpie 网关返回 JSON-RPC `error` 或 `result.isError: true` 或无有效来源 URL
- **THEN** 服务端抛出可读错误信息，在 `auto` 模式下继续回退到后续引擎

### Requirement: 免密钥多引擎回退与反爬假结果校验
系统在未配置商业搜索 API Key 或 `engine` 为 `auto` 时，SHALL 支持 Exa 公开 MCP（`exa-mcp`）、百度网页（`baidu`）、搜狗网页（`sogou`）、DuckDuckGo（`duckduckgo`）与 Bing（`bing`）五级免密钥回退链（`exa-mcp → baidu → sogou → duckduckgo → bing`）；对免密钥 HTML 网页抓取结果 SHALL 执行查询词项相关性校验，拒绝将搜索引擎返回的反爬无关页面当作有效搜索结果返回给模型。

#### Scenario: 默认自动模式优先通过 Exa 公开 MCP 返回结构化来源与高亮摘要
- **WHEN** 服务端未配置带密钥搜索引擎，且用户以 `engine: 'auto'` 发起检索（如「英雄联盟 S16 2026 赛程」）
- **THEN** 服务端优先向 `https://mcp.exa.ai/mcp` 发送 `web_search_exa` JSON-RPC 请求，解析 SSE 或 JSON 响应中的 Title / URL / Published / Highlights 并返回有效来源列表

#### Scenario: Exa 公开 MCP 限流或不可达时自动回退至百度与搜狗网页
- **WHEN** `exa-mcp` 返回 HTTP 429、超时或错误响应，且百度网页返回自然结果（或百度触发安全验证后由搜狗网页返回自然结果）
- **THEN** 服务端将失败引擎置入短暂冷却并按 `baidu → sogou` 顺序无缝回退，过滤广告与站内占位链接后返回真实目标 URL 与摘要

#### Scenario: Bing 返回反爬无关页面时拒收并报错或继续回退
- **WHEN** 对多词查询（如「英雄联盟 S16 2026 赛程」或「iPhone 17 Pro 价格 参数」）发起 Bing 网页抓取，且上游返回 HTTP 200 但全部条目均为与查询词无关的反爬假页面
- **THEN** `runBingSearch` 判定相关性校验失败并抛出明确错误，不将无关页面作为成功检索结果返回给调用方

#### Scenario: 已配置带密钥主引擎仍保持最高优先级
- **WHEN** `engine: 'auto'` 同时携带有效的带密钥 `primaryEngine`（如 Tavily / Brave / DeepSeek）
- **THEN** 服务端先尝试 `primaryEngine`，仅在其失败时才依次进入 `exa-mcp → baidu → sogou → duckduckgo → bing` 免密钥回退链
