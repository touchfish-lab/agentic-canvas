# agentic-canvas

支持 AI Agent 协作的智能画布应用。用户可在画布上进行元素创作与编辑，通过自然语言向 Agent 询问画布内容、驱动工具改写画布、按操作日志或指令轮次一键撤销，并与同房间协作者同步画布事务。

## 核心能力与自研范围

- **自研核心画布引擎**：画布数据模型、归因事务存储（Zustand headless store）、结构不变量校验、原生 SVG 渲染、正交折线连线路由、几何计算与协同中继协议全部自主编写，不依赖 `tldraw`、`Excalidraw`、`react-flow`、`konva` 等第三方白板或图形库。
- **结构化归因事务流**：用户本地操作、Agent 工具调用与远端协作者更新均封装为包含 `origin`、`actorId`、`episode` 与混合逻辑时钟 `hlc` 的 `AttributedTransaction`，支持整批原子提交、按轮次（`episode`）逆向撤销以及元素归因视觉着色。
- **可替换 Agent Runtime 与工具协议**：抽象统一的 `AgentRuntime` 与 provider 无关工具 schema，支持 Mock Agent、OpenAI 兼容接口（如 DeepSeek）与 Anthropic 原生接口无缝切换；提供 `create_elements`、`update_elements`、`connect_elements`、`delete_elements`、`arrange_elements`、`create_scene`、`reflow_scene`、`search_elements`、`inspect_canvas`、`summarize_canvas_history`、`web_search`、`research_web`、`research_brief`、`analyze_reference`、`environment_image` 与 `generate_image` 等工具。
- **应用内供应商配置与热切换**：设置抽屉内可直接填写并切换 OpenAI 兼容 / Anthropic 供应商与 API Key，保存后服务端热生效、无需重启；配置落盘为 `.data/provider-config.json`（0600，已 gitignore），GET 只返回脱敏状态，写操作仅允许本机 loopback。
- **三层质量底座与 CI 门禁**：36 项 Playwright 功能矩阵 E2E、36 题无头 AI 工作流评测（含 108 题扰动压测）、属性混沌测试与定向变异探针；`eval:mock` / `test:matrix` / Playwright E2E 均已纳入 CI，详见 [docs/QA-AND-EVAL-FRAMEWORK.md](docs/QA-AND-EVAL-FRAMEWORK.md)。
- **轻量多人协同与降级保护**：内置基于 HTTP Upgrade 与自定义 WebSocket 帧编解码（`src/server/ws-codec.ts`）的房间中继服务 `/ws/collab`，采用 `(hlc, actorId)` 全序裁决的元素级 Last-Write-Wins（LWW）策略；断网或切换单机模式后自动降级，本地编辑与 Agent 调用持续可用。

## 环境要求

- **Node.js**：`^22.12.0 || ^24.0.0 || >=26.0.0`（见 `package.json` 的 `engines` 字段）
- **npm**：随 Node.js 自带
- **OpenSpec CLI**（规格验证，可选全局安装）：`npm install -g @fission-ai/openspec@1.14.0`

安装依赖：

```bash
npm install
```

## 启动方式

### 1. 本地 Mock 模式（零外部密钥，默认开发模式）

适合本地开发、自动化调试与无网络演示：

```bash
npm run dev
```

启动后访问终端输出的地址（默认为 `http://localhost:5173`）。默认配置 `VITE_AGENT_PROVIDER=mock`，无需任何外部 API 密钥即可体验完整画布创作、Mock Agent 对话、工具调用与撤销。

### 2. 真实大模型接入模式

1. 复制环境模板文件到本机 `.env`（`.env` 已被 `.gitignore` 排除，严禁将密钥提交至仓库）：

```bash
cp .env.example .env
```

2. 编辑 `.env`，填写服务端持有的 API 密钥及前端切换变量（所有上游模型密钥仅保留在服务端代理中读取，不注入浏览器打包产物）。以 OpenAI 兼容网关为例：

```env
VITE_AGENT_PROVIDER=openai-compatible
VITE_AGENT_MODEL=deepseek-chat
OPENAI_API_KEY=sk-your-key-here
OPENAI_BASE_URL=https://api.deepseek.com/v1
```

若使用 Anthropic 兼容接口，可改为设置 `VITE_AGENT_PROVIDER=anthropic`、`ANTHROPIC_API_KEY` 与 `ANTHROPIC_BASE_URL`。同时支持在界面顶部设置抽屉中直接切换运行模式。

3. 启动开发服务器：

```bash
npm run dev
```

### 3. 多人协同模式（双标签页与局域网联机）

开发服务器（`npm run dev`）与独立 Node 服务端（`npm start`）均同端口挂载了 `/ws/collab` WebSocket 协同中继。

- **本机双标签页演示**：
  1. 运行 `npm run dev`，打开浏览器访问 `http://localhost:5173`；
  2. 点击画布右上角协同按钮切换为「开启协同」，点击复制链接；
  3. 在同一浏览器新建标签页或隐私窗口打开该带 `?room=...` 参数的链接，两端自动加入同一房间、共享在线成员列表并实时同步画布编辑与 AI 创作（两标签页通过 `sessionStorage` 分配独立 `actorId`）。
- **局域网跨设备联机**：
  1. 在宿主机运行局域网监听脚本，将 Vite 服务暴露到局域网网卡：
     ```bash
     npm run dev:lan
     ```
  2. 其他设备通过浏览器访问宿主机局域网地址（例如 `http://192.168.x.x:5173/?room=<roomId>`）。
  3. 若前端部署与独立协同服务端分离运行，可在 `.env` 中设置 `VITE_COLLAB_WS_URL=ws://<宿主机IP>:8787/ws/collab` 指定中继地址。

### 4. 独立 Node 生产服务端模式

一键构建前端资源、编译独立 Node 服务端代码并启动同源生产宿主（默认监听 `0.0.0.0:8787`，自动读取工作目录 `.env` 并托管 `dist/` 静态文件）：

```bash
npm start
```

或者分步执行：

```bash
npm run build
npm run build:server
node build/server/server/index.js
```

独立服务端同端口提供前端静态页面托管、全部 `/api/*` 代理接口（`/api/health`、`/api/openai/*`、`/api/anthropic/*`、`/api/embeddings`、`/api/web-search`、`/api/image`、`/api/image-gen`、`/api/generated/*`、`/api/environment-image`、`/api/vision`）以及 `/ws/collab` 协同中继。

## 环境变量说明

所有环境变量模板见 [.env.example](.env.example)。`VITE_*` 变量会参与前端编译，严禁在 `VITE_*` 中存放任何密钥。

| 变量名                                                         | 作用域 | 默认值                         | 说明                                                                                                      |
| -------------------------------------------------------------- | ------ | ------------------------------ | --------------------------------------------------------------------------------------------------------- |
| `VITE_AGENT_PROVIDER`                                          | 客户端 | `mock`                         | 默认运行模式：`mock` \| `openai-compatible` \| `anthropic`                                                |
| `VITE_AGENT_MODEL`                                             | 客户端 | 空                             | 默认模型名称，例如 `deepseek-chat`、`gpt-4o`、`claude-3-7-sonnet-latest`                                  |
| `VITE_AGENT_BASE_URL`                                          | 客户端 | `/api/openai`                  | 客户端同源代理前缀                                                                                        |
| `VITE_AGENT_CONTEXT_WINDOW`                                    | 客户端 | 按模型解析                     | 可选上下文窗口字符/token 预算覆盖                                                                         |
| `VITE_AGENT_OUTPUT_TOKENS`                                     | 客户端 | 按模型解析                     | 可选单轮输出预算覆盖                                                                                      |
| `VITE_AGENT_IMAGE_MODE`                                        | 客户端 | `local`                        | 附件图片传输策略：`local`（本地像素摘要）\| `native`（原生图片块）                                        |
| `VITE_AGENT_SEARCH_MODE`                                       | 客户端 | `keyword`                      | 元素检索模式：`keyword`（关键词）\| `semantic`（向量检索）\| `hybrid`（混合检索，异常自动降级本地关键词） |
| `VITE_AGENT_OCR`                                               | 客户端 | 启用                           | 附件本地 OCR：默认启用，设为 `off` 关闭（关闭后不加载 tesseract.js WASM）                                 |
| `VITE_AGENT_OCR_LANG`                                          | 客户端 | `eng+chi_sim`                  | OCR 识别语言包                                                                                            |
| `VITE_AGENT_OCR_WORKER_PATH` / `_LANG_PATH` / `_CORE_PATH`     | 客户端 | 空                             | 离线或自托管 tesseract 资源路径（CDN 不可达时使用）                                                       |
| `VITE_COLLAB_WS_URL`                                           | 客户端 | 同源 `/ws/collab`              | 自定义协同 WebSocket 中继完整地址，未设置时自动沿用当前页面主机                                           |
| `OPENAI_API_KEY`                                               | 服务端 | 空                             | OpenAI 兼容上游密钥                                                                                       |
| `OPENAI_BASE_URL`                                              | 服务端 | `https://api.openai.com/v1`    | OpenAI 兼容上游地址                                                                                       |
| `ANTHROPIC_API_KEY`                                            | 服务端 | 空                             | Anthropic 上游密钥                                                                                        |
| `ANTHROPIC_BASE_URL`                                           | 服务端 | `https://api.anthropic.com/v1` | Anthropic 上游地址                                                                                        |
| `WEB_SEARCH_BASE_URL`                                          | 服务端 | 同上                           | 联网搜索上游网关地址（默认复用 `OPENAI_API_KEY`）                                                         |
| `WEB_SEARCH_MODEL`                                             | 服务端 | `deepseek-chat`                | 联网搜索模型名                                                                                            |
| `COMFYUI_BASE_URL`                                             | 服务端 | 空                             | 本机 ComfyUI 服务地址（如 `http://127.0.0.1:8188`）                                                       |
| `COMFYUI_WORKFLOW_PATH`                                        | 服务端 | 空                             | API 格式 ComfyUI workflow JSON 路径（含占位符）                                                           |
| `GENERATED_ASSET_DIR`                                          | 服务端 | `.data/generated`              | 生成图片磁盘缓存目录                                                                                      |
| `VISION_API_KEY` / `VISION_BASE_URL` / `VISION_MODEL`          | 服务端 | 空                             | 可选远程 VLM 视觉参考分析配置                                                                             |
| `EMBEDDING_API_KEY` / `EMBEDDING_BASE_URL` / `EMBEDDING_MODEL` | 服务端 | 空                             | 可选向量语义检索配置                                                                                      |
| `HOST` / `PORT` / `STATIC_DIR`                                 | 服务端 | `0.0.0.0` / `8787` / `dist`    | 独立 Node 服务端监听地址、端口与前端构建产物目录                                                          |

## 目录结构

```text
agentic-canvas/
├─ docs/                 # 课题文档、分工章程、接口定案与架构说明
├─ openspec/             # OpenSpec 规格库与变更档案
├─ e2e/                  # Playwright 真机 E2E 与 36 项功能矩阵映射
├─ evals/                # 无头 AI 工作流评测（题集、评分器、扰动引擎）
├─ scripts/              # 质量门禁辅助脚本（功能矩阵校验、变异探针等）
├─ src/
│  ├─ shared/            # 三线共管公共类型、HLC、几何库、工具与 Runtime 接口定义
│  ├─ canvas/            # [A线] Headless Store、结构不变量、持久化、归因引擎、SVG 渲染、交互、布局与协同客户端
│  ├─ agent/             # [B线] Agent Runtime 适配、AgentHarness 编排、上下文构建、会话恢复与对话面板
│  ├─ tools/             # [C线] Tool Registry、入参校验、内置画布/场景/搜索工具与规则引擎
│  ├─ server/            # [A/B/C] 独立 Node HTTP 宿主、/ws/collab 协同中继与各类同源 /api/* 代理
│  └─ app/               # 应用组装层、工作区布局、多画布管理、历史撤销与样式
├─ package.json
├─ tsconfig.json         # 前端与测试 TypeScript 配置
├─ tsconfig.server.json  # 服务端 TypeScript 类型检查配置
├─ tsconfig.server.build.json # 独立 Node 服务端输出编译配置
└─ vite.config.ts        # 开发/预览服务器配置（含 /api/* 与 /ws/collab 中间件）
```

## 开发与校验命令

| 命令                                             | 用途                                                                  |
| ------------------------------------------------ | --------------------------------------------------------------------- |
| `npm run lint`                                   | ESLint 静态检查（零错误通过）                                         |
| `npm run format:check`                           | Prettier 格式校验（`npm run format` 自动格式化）                      |
| `npm run typecheck`                              | 前端（`tsconfig.json`）与服务端（`tsconfig.server.json`）全量类型检查 |
| `npm test`                                       | Vitest 单次全量自动化测试（node 与 jsdom 双环境）                     |
| `npm run build`                                  | 前端类型检查与生产构建（输出到 `dist/`）                              |
| `npm run build:server`                           | 编译独立 Node 服务端（输出到 `build/server/`）                        |
| `npx @fission-ai/openspec@1.14.0 validate --all` | OpenSpec 全量规格与变更校验                                           |
| `npm run test:coverage`                          | Vitest 单次运行并输出核心纯逻辑层的 V8 分支覆盖率                     |
| `npm run test:matrix`                            | 校验 E2E 用例与 36 项功能矩阵 100% 映射                               |
| `npm run eval:mock`                              | 无头 AI 工作流基线评测（36 题，零外部密钥）                           |
| `npm run eval:perturb`                           | 抗饱和扰动压测（36 → 108 题）                                         |
| `npm run test:e2e`                               | 构建生产宿主并运行全套 Playwright Chromium E2E                        |
| `npm run test:gaps`                              | 未覆盖分支与定向变异探针击杀报告                                      |

CI 门禁实际执行顺序：`lint` → `format:check` → `typecheck` → `test` → `eval:mock` → `build` + `build:server` → `test:matrix` → Playwright E2E（见 [.github/workflows/ci.yml](.github/workflows/ci.yml)）。本地提交 PR 前至少跑完 `lint` / `format:check` / `typecheck` / `test` / `build`。

## 相关文档

- 架构与模块说明：[docs/AGENT-ARCHITECTURE.md](docs/AGENT-ARCHITECTURE.md)
- 工具协议、安全机制与离线规则引擎：[docs/TOOLS-AND-SAFETY.md](docs/TOOLS-AND-SAFETY.md)
- Agent Runtime 动态规划与供应商可替换性验证：[docs/B-RUNTIME-AND-PARITY.md](docs/B-RUNTIME-AND-PARITY.md)
- 语义检索与多人协同历史汇报说明：[docs/B-SEARCH-AND-COLLAB-SUMMARY.md](docs/B-SEARCH-AND-COLLAB-SUMMARY.md)
- M4 阶段验收与演示彩排指南：[docs/M4-ACCEPTANCE-AND-DEMO.md](docs/M4-ACCEPTANCE-AND-DEMO.md)
- 全功能测试、无头 AI 评测与自迭代质量框架：[docs/QA-AND-EVAL-FRAMEWORK.md](docs/QA-AND-EVAL-FRAMEWORK.md)
- 课题任务基准：[docs/PROJECT_BRIEF.md](docs/PROJECT_BRIEF.md)
- 团队分工与协作流程：[docs/TEAM_PLAN.md](docs/TEAM_PLAN.md)
- 协作工作指引：[AGENTS.md](AGENTS.md)
