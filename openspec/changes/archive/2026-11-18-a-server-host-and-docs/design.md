# 技术设计: a-server-host-and-docs

## 1. 独立 Node 服务端路由与选项兼容设计

- `createAgenticServer(env, options?)` 保持第一个参数 `env` 向后兼容，新增可选第二个参数 `{ readonly staticDir?: string }`。
- 在 `src/server/index.ts` 中复用各服务端处理模块（`handleImageProxy`、`handleImageGeneration`、`openGeneratedAsset`、`handleEnvironmentImage`、`handleVision`），配置提取规则与 `vite.config.ts` 中间件保持一致：
  - `GET /api/image`：校验查询参数 `url`，缺省返回 400 JSON，合法时委托 `handleImageProxy(source)`；
  - `POST /api/image-gen`：读取 `COMFYUI_BASE_URL` 与 `COMFYUI_WORKFLOW_PATH` 并委托 `handleImageGeneration`；
  - `GET /api/generated/*`：读取路径后缀文件名并委托 `openGeneratedAsset`，返回文件流与 `cache-control: public, max-age=3600`，未命中返回 404 JSON；
  - `POST /api/environment-image`：委托 `handleEnvironmentImage`；
  - `POST /api/vision`：按 `VISION_*` 优先、缺失回退 `OPENAI_*` / `VITE_AGENT_MODEL` 构造 `VisionOptions` 并委托 `handleVision`。
- 整条请求处理外层使用 `try/catch` 捕获意外异常，返回 502 JSON，确保异常请求不会中断服务端进程或影响同端口 `/ws/collab` 连接。

## 2. 生产静态产物安全托管与独立编译

- 当 `options?.staticDir` 对应目录存在且可访问时，对非 `/api/` 前缀的 `GET` / `HEAD` 请求执行静态查找：
  - 将 `decodeURIComponent(url.pathname)` 去掉前导斜杠并通过 `path.resolve(rootDir, relativePath)` 计算目标路径；
  - 使用 `path.relative(rootDir, candidate)` 检验结果不以 `..` 开头且非绝对路径，拦截目录穿越请求返回 403 JSON；
  - 命中普通文件时按扩展名设置 `content-type`，`HEAD` 仅写响应头，`GET` 返回文件读取流；
  - 若目标不存在、路径未含文件扩展名且 `staticDir/index.html` 存在，则返回 `index.html` 支持单页应用路由刷新。
- 新增 `tsconfig.server.build.json` 继承 `tsconfig.server.json`，输出编译后的 ESM JS 至 `build/server/` 并排除 `__tests__` 与 `*.test.ts`；在直接运行 `build/server/server/index.js` 时通过 `process.loadEnvFile` 加载工作目录 `.env`（若存在）并默认绑定 `HOST`（默认 `0.0.0.0`）与 `PORT`（默认 `8787`）。

## 3. 协同地址配置策略

- `src/canvas/collab/client.ts` 的 `resolveCollabWsUrl()` 依次检查显式 `wsUrl` 与 `import.meta.env.VITE_COLLAB_WS_URL`（经 `trim()` 非空判定后直接返回），未配置时保持依据当前页面 `window.location.host` 与协议推导同源 `/ws/collab`。
- 配合 `package.json` 的 `dev:lan`（`vite --host`），支持局域网多设备通过同一主机 IP 或自定义中继地址进行实时协同演示。

## 4. 文档统稿方案

- `README.md` 覆盖项目介绍、技术构成与自研范围、四种运行模式、环境变量表、目录布局与开发校验命令。
- `docs/AGENT-ARCHITECTURE.md` 采用 Mermaid 图表呈现系统链路、场景重构流与协同同步流程，系统阐述画布数据模型、归因事务与视觉着色、协同架构以及第三方库清单与自研模块边界。
