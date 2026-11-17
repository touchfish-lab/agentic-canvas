# server-host Specification

## Purpose

定义独立 Node 生产服务端宿主契约：约束 `createAgenticServer` 全量同源 `/api/*` 代理路由与同端口 `/ws/collab` 协同中继挂载、前端静态构建产物安全托管与目录越界防护，以及协同客户端自定义 WebSocket 地址解析。

## Requirements

### Requirement: 独立服务端全量 API 路由一致性

独立 Node 服务端入口 `createAgenticServer` 必须（MUST）挂载与 Vite 开发代理一致的全部同源 `/api/*` 路由，包括 `/api/health`、`/api/openai/*`、`/api/anthropic/*`、`/api/web-search`、`/api/image`、`/api/image-gen`、`/api/generated/*`、`/api/environment-image` 与 `/api/vision`，并在同一 HTTP 端口处理 `/ws/collab` WebSocket 升级请求。

#### Scenario: 独立服务端路由可用性与参数校验

- **WHEN** 客户端向 `createAgenticServer` 请求 `/api/image`（缺失 `url` 参数）、`/api/image-gen`（未配置 ComfyUI）、`/api/vision`（未配置视觉模型）或 `/api/generated/<id>.png`
- **THEN** 服务端按各接口约定返回对应状态码与 JSON 错误或合法生成图二进制流，且不会因未捕获异常终止进程

### Requirement: 生产静态资源安全托管与协同地址配置

`createAgenticServer` 必须（MUST）支持通过可选 `staticDir` 参数托管前端构建产物、按扩展名返回正确 MIME 类型及单页应用首页回退，并必须（MUST）拦截任何目录穿越路径；协同客户端 `CanvasCollabClient` 在配置了非空 `VITE_COLLAB_WS_URL` 时必须（MUST）优先连接该 WebSocket 地址，未配置时回退至同源 `/ws/collab`。

#### Scenario: 静态资源读取与目录越界防护

- **WHEN** 服务端启用 `staticDir` 托管并收到首页、静态脚本、无扩展名路径以及包含 `..` 穿越片段的请求
- **THEN** 首页与静态资源返回 HTTP 200 及对应 `content-type`，未知无扩展名路径回退返回 `index.html`，目录穿越请求返回 403 且不会读取越界文件

#### Scenario: 自定义协同 WebSocket 地址优先解析

- **WHEN** 环境配置提供非空 `VITE_COLLAB_WS_URL` 或显式传入 `wsUrl`
- **THEN** `CanvasCollabClient` 优先按显式参数与 `VITE_COLLAB_WS_URL` 建立协同连接，未配置时自动推导当前主机同源 `/ws/collab`
