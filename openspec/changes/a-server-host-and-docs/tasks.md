# 任务清单: a-server-host-and-docs

> 关联 Issue: #85 · 负责人: `SummerOneTwo × A线`

## 1. OpenSpec 与 Issue 准备

- [x] 1.1 创建跟踪 Issue #85 与分支 `feat/a-server-host-and-docs`
- [x] 1.2 完成 `openspec/changes/a-server-host-and-docs` 变更工件并通过 `openspec validate`

## 2. 独立服务端全路由、静态托管与协同地址配置

- [x] 2.1 更新 `src/server/index.ts`：补齐 `/api/image`、`/api/image-gen`、`/api/generated/*`、`/api/environment-image` 与 `/api/vision` 路由及异常保护
- [x] 2.2 为 `createAgenticServer` 增加可选 `staticDir` 静态产物托管、MIME 映射、SPA 回退与路径越界校验，并在主模块入口支持 `.env` 加载与默认 `dist/` 挂载
- [x] 2.3 新增 `tsconfig.server.build.json`，并在 `package.json` 增加 `dev:lan`、`build:server` 与 `start` 启动脚本，并在 ESLint 与 Prettier 配置中忽略 `build/`
- [x] 2.4 更新 `src/canvas/collab/client.ts` 与 `.env.example`，支持 `VITE_COLLAB_WS_URL` 配置协同地址

## 3. 自动化测试覆盖

- [x] 3.1 新增 `src/server/__tests__/server-routes.test.ts` 验证全量 `/api/*` 路由、生成资产读取、静态文件与越界拦截及同端口 `/ws/collab` 转发
- [x] 3.2 在 `src/canvas/__tests__/collab.test.ts` 补充自定义协同地址解析与双端并发收敛用例

## 4. 文档统稿与全量验证

- [x] 4.1 编写完整仓库 `README.md`（启动方式、环境变量、目录结构与校验命令）
- [x] 4.2 统稿更新 `docs/AGENT-ARCHITECTURE.md`（Mermaid 架构图、A 线画布/渲染/协同架构章节与第三方能力说明）
- [x] 4.3 完成全量 CI 门禁命令验证、`build:server` 编译后进程冒烟测试，并确认 `src/shared/` 零改动
