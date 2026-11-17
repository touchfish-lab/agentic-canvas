# 变更提案: a-server-host-and-docs

## 概述

将独立 Node 服务端入口 `src/server/index.ts` 与开发服务器的全部能力保持一致，补齐图片代理、图像生成、生成资产读取、场馆背景图与视觉分析路由，增加生产静态资源托管与独立服务端编译启动脚本，同时扩展协同客户端支持通过 `VITE_COLLAB_WS_URL` 指向自定义中继地址，并完成根目录 `README.md` 与架构说明文档 `docs/AGENT-ARCHITECTURE.md` 的全链路交付统稿。

## 变更范围

- **服务端全量路由与生产宿主**（`src/server/index.ts`、`tsconfig.server.build.json`、`package.json`、`eslint.config.js`、`.prettierignore`）：
  - 在 `createAgenticServer` 中挂载 `/api/image`、`/api/image-gen`、`/api/generated/*`、`/api/environment-image` 与 `/api/vision`，保持既有 `/api/health`、`/api/web-search`、`/api/openai/*`、`/api/anthropic/*` 与 `/ws/collab` 行为不变；
  - 为 `createAgenticServer` 增加可选 `staticDir` 参数，在同端口上安全托管前端构建产物，支持 MIME 类型识别、单页应用路由回退及目录越界拦截；
  - 直接启动独立服务端进程时按需加载工作目录 `.env`，并在存在 `dist/index.html` 时默认挂载 `dist/` 目录，新增 `dev:lan`、`build:server` 与 `start` 命令，同时在 ESLint 与 Prettier 中忽略 `build/` 编译产物目录。
- **协同地址配置**（`src/canvas/collab/client.ts`、`.env.example`）：
  - `resolveCollabWsUrl()` 优先采用非空 `VITE_COLLAB_WS_URL` 配置，未配置时保持同源 `/ws/collab` 推导。
- **交付文档统稿**（`README.md`、`docs/AGENT-ARCHITECTURE.md`）：
  - 编写完整 `README.md`，说明启动方式、环境变量、目录结构、团队分工与本地校验命令；
  - 统稿更新 `docs/AGENT-ARCHITECTURE.md`，将全篇示意图统一为 Mermaid 图表，补齐 A 线画布模型、渲染与归因着色、HLC 与元素级 LWW 多人协同架构及第三方能力边界说明。

## 不包含内容（Non-goals）

- 不修改 `src/shared/` 下的任何公共类型与常量定义；
- 不修改在审 PR #82 涉及的前端工作台 UI 组件与面板状态代码。
