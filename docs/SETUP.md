# 运行、配置与数据

## 从干净检出启动

使用 Node.js 24 和 npm。支持区间见 [engines](../package.json)。在仓库根目录执行 `npm ci`，保留锁文件确保安装一致。

| 入口 | 运行方式 | 用途 |
| --- | --- | --- |
| 本地开发 | `npm run dev` | Vite 默认使用 5173，端口占用时看终端。插件提供开发期 API |
| 局域网开发 | `npm run dev:lan` | 只在可信网络中使用 |
| 独立服务 | `npm start` | 先构建两端，再由 Node 监听 `0.0.0.0:8787`，提供 `dist/`、API 和 WebSocket |
| 已构建产物 | `node build/server/server/index.js` | 先运行 `npm run build` 和 `npm run build:server`，从仓库根目录启动 |
| 静态预览 | `npm run preview` | 用于前端检查。验收模型与协作请启动独立服务 |

本机演示推荐 `HOST=127.0.0.1 npm start`。独立服务启动后可分别检查进程和数据库。

```sh
curl -fsS http://127.0.0.1:8787/api/health
curl -fsS http://127.0.0.1:8787/api/db/health
```

## 连接真实模型

1. 用本机浏览器打开服务，在工作台侧栏进入 **设置 → 模型**。使用支持工具调用的 OpenAI 兼容接口或 Anthropic 接口。
2. 选择服务商预设，填写该协议对应的 Base URL、模型 ID 和密钥。确认接口根路径与网关一致，例如 OpenAI 兼容服务通常以 `/v1` 结尾。不要粘贴完整的对话请求地址。
3. 点击 **测试连接**，通过后点击 **保存并启用**。应用内保存的服务商无需重启，检查输入区模型菜单。发一条[建图指令](DEMO.md)，展开工具记录并核对画布。测试连接成功只能说明接口可达。
4. 需要联网资料时再去 **设置 → 搜索** 配置引擎。模型、网页搜索、向量检索和图像服务各有独立的可用条件。

默认仅允许回环来源写入服务商配置。服务端将配置保存到 `.data/provider-config.json`，应用内已保存的设置优先。服务端对前端返回脱敏信息，配置文件本身含密钥，备份和分发时要排除。远端部署优先在服务端管理配置。详见[配置存储与校验](../src/server/provider-config.ts)。

没有显式搜索配置时，服务端可能复用服务商或 `OPENAI_API_KEY`。仅提供搜索密钥或地址时，未指定引擎将按 DeepSeek 处理。使用其他上游请核对实际搜索引擎和密钥去向，演示无需联网时关闭搜索。

## 使用环境变量

按需将 [.env.example](../.env.example) 复制成未跟踪的 `.env`，保留已有配置。修改前端 `VITE_` 值后重启开发服务或重建页面。所有密钥只放在服务端，不能加 `VITE_` 前缀。

| 用途 | 主要变量 | 说明 |
| --- | --- | --- |
| 模型 | `VITE_AGENT_PROVIDER`、`VITE_AGENT_MODEL` | `mock`、`openai-compatible` 或 `anthropic` |
| 上游 | `OPENAI_BASE_URL`、`OPENAI_API_KEY`、`ANTHROPIC_BASE_URL`、`ANTHROPIC_API_KEY` | 匹配选中的协议，浏览器访问同源代理 |
| 预算 | `VITE_AGENT_CONTEXT_WINDOW`、`VITE_AGENT_OUTPUT_TOKENS` | 选填，默认按模型解析 |
| 元素检索 | `VITE_AGENT_SEARCH_MODE`、`EMBEDDING_BASE_URL`、`EMBEDDING_MODEL`、`EMBEDDING_API_KEY` | 支持关键词、语义及混合，向量不可用时检查降级信息 |
| 网页检索 | `WEB_SEARCH_ENGINE`、`WEB_SEARCH_BASE_URL`、`WEB_SEARCH_MODEL`、`WEB_SEARCH_API_KEY` | 未配置时使用内置自动搜索。支持的引擎与无密钥条件见[实现](../src/server/web-search.ts) |
| 图像与附件 | `VISION_*`、`COMFYUI_*`、`VITE_AGENT_OCR*` | 视觉模型、本地工作流和 OCR 资源分别配置。离线前准备语言包 |
| 宿主 | `HOST`、`PORT`、`STATIC_DIR`、`VITE_COLLAB_WS_URL` | 默认静态目录 `dist`，协作路径 `/ws/collab` |
| 数据 | `AGENTIC_DB_PATH`、`AGENTIC_DB_AUTO_HYDRATE`、`ENABLE_LLM_CACHE` | 可指定 SQLite 路径，关闭空本地库自动恢复，按需启用响应缓存 |

## 独立宿主的接口

完整分发逻辑见 [Node 入口](../src/server/index.ts)，开发环境挂载见 [Vite 配置](../vite.config.ts)。

| 路径 | 用途 |
| --- | --- |
| `/api/settings/providers` | GET 查看脱敏配置，PUT 保存，DELETE 清除。写操作默认限本机 |
| `/api/settings/providers/test`、`/api/settings/providers/models`、`/api/settings/providers/search-test` | 模型连通性、模型列表、搜索测试 |
| `/api/openai/*`、`/api/anthropic/*` | 对话和工具调用代理 |
| `/api/db/sessions`、`/api/db/agent-sessions/:id` | 画布会话和按画布区分的对话事件，见[持久化路由](../src/server/persistence-api.ts) |
| `/api/embeddings`、`/api/web-search` | 向量化与网页检索 |
| `/api/vision`、`/api/image`、`/api/image-gen`、`/api/environment-image`、`/api/generated/*` | 图像分析、图片代理、图像生成及资源读取 |

## 保存、迁移和故障检查

- 浏览器按来源保存本机画布、对话与偏好。端口、域名或浏览器配置文件改变会切换本地存储。先确认画布和保存状态，重要内容另行导出。
- 服务端默认使用 `.data/agentic-canvas.db`。迁移时先停止写入，备份数据目录，限制访问。测试可用 `AGENTIC_DB_PATH=:memory:` 和 `AGENTIC_DB_AUTO_HYDRATE=0`。后者只控制自动恢复。
- 连接成功却只返回文字时，检查模型菜单、工具调用支持和执行记录。遇到 401、403 或 404 时依次核对密钥权限、协议和路径。模型目录读取失败时可核对实际模型 ID。
- 使用反向代理时保留 `/api/`、流式响应和 `/ws/collab` 升级。服务本身没有为公共多租户部署提供完整的账号隔离。对外暴露前需在宿主侧限制访问。
- [Dockerfile](../Dockerfile) 和 [Compose](../docker-compose.yml) 提供另一种部署方式。执行 `docker compose up -d --build` 前，确保容器中的 `node` 用户对挂载的 `./.data` 有写权限。可选的 `local-llm` 配置启动 Ollama 服务，模型仍需单独准备并接入。

[返回导览](README.md) · [正式验收](ACCEPTANCE.md)
