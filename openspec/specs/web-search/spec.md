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
