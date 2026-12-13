# Agentic Canvas

> **从零自研的 AI 原生空间优先智能协作画布** —— 画布即主界面工作台，融合原生 SVG 归因画布引擎、统一画布指令栏（破冰卡 / 选区跟随 / 拖拽 `@` 引用 / 上下文光圈）、流式生长虚影、自动应用 + 原地改动回执、右下角静默体检胶囊、Scene Frame 与三级语义缩放（LOD），以及轻量化多人实时协同。

- **零第三方白板库**：画布模型、归因事务流、几何算法、原生 SVG 渲染、正交避让连线、WebSocket 帧编解码与 HLC/LWW 协同全部自主编写（不依赖 `tldraw`、`Excalidraw`、`react-flow`、`konva`）。
- **开箱即用 + 30 秒直连真实模型**：内置零密钥 `MockAgentRuntime` 本地即跑；同时支持在侧栏**设置**直接填入 DeepSeek / OpenAI / Anthropic / OpenRouter / Ollama 等任意供应商密钥，一键测通并热生效，无需手改 `.env` 或重启服务。
- **空间优先交互与安全可控**：冷启动直达全幅画布，非高危 AI 改写边生成（流式虚影）边自动落库并弹出原地改动回执（一键按轮次撤回且保留人工文字等未重叠编辑），仅批量删除 `>= 3` 项触发画布原地红框拦截，支持按需「归因透镜」与停手 2.5s 才出现的右下角静默体检胶囊。

---

## 核心特性一览

| 维度                                    | 核心能力                                                                                                                                                                                                                                                                                                           |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **空间优先工作台与视觉体验**            | 无独立首页直达全幅画布；顶部精简操作栏 + 默认收起的右侧浮层「对话与审计」抽屉；8 套声明式主题预设（4 浅 + 4 深，默认 `swiss-daylight` / `linear-graphite`）与 SVG/PNG 导出色值保真联动；专注无界模式（`Ctrl/Cmd+Shift+F`）；多画布会话管理与 **Scene Frame** 容器（框内重排 / 拖出解绑）及 **三级语义缩放（LOD）** |
| **统一画布指令栏与 `+`/`@`/`/` 上下文** | 空画布时以居中破冰卡引导（粘贴转图 / 发散导图 / 瑕疵订单示例），非空时收敛为底部常驻指令栏；支持画布选区自动跟随 Chip、拖拽画布元素直达指令栏生成 `@` 引用、同源虚线上下文光圈，以及 `+` / `/` 结构化技能与精确无裁剪 `<canvas_context>` 注入                                                                      |
| **流式虚影、原地回执与批量删除拦截**    | AI 生成期间先呈现无副作用的 SVG **流式生长虚影**；非高危改动自动落库并给出 3s 三色发光与「AI 改了 N 处 · 撤回此轮 · 详情」原地胶囊（视口外贴边带方向箭头）；仅 `dryRun` 级联删除 `>= 3` 个元素时就地弹出红色并集框与确认条（捕获阶段保护编辑区 `Enter`）                                                           |
| **应用内供应商与密钥配置**              | 内置 DeepSeek / OpenAI / Anthropic / OpenRouter / Ollama / 自定义预设；支持**测试连接**、**保存并启用**、**清除本地密钥**；密钥仅由服务端以 `0600` 权限落盘 `.data/provider-config.json`、浏览器 `localStorage` 零明文留存、跨预设切换自动隔离密钥                                                                 |
| **可控 Agent Harness**                  | 洋葱圈中间件管道（`beforeModel` / `beforeTool` / `afterTool` / `onError` / `onComplete`）、步数与死循环熔断、**运行中实时 Steering 插话纠偏**、批量删除守卫与结构化场景路由校验                                                                                                                                    |
| **结构化场景、静默体检与海报下线**      | 确定性排版引擎专注思维导图、时间线与对比表三种拓扑/结构场景（`create_scene` / `reflow_scene`；海报场景界面与工具入口已下线）；纯规则引擎 `inspect_canvas` + **右下角静默体检胶囊**（停手 `2.5s` 且有问题才浮现，悬停全选高亮，一键 `audit-and-fix` 修复，按问题签名暂不提示）                                      |
| **按需归因透镜与多人协同**              | 所有人工与 AI 改写统一封装为 `AttributedTransaction`；归因染色改为顶栏「归因透镜」按需开关，并在抽屉内支持悬停轮次 / 协作者临时高亮；自研 `/ws/collab` 房间中继 + `(HLC, actorId)` 元素级 LWW 强最终一致收敛，断网自动降级单机                                                                                     |
| **全链路质量与 AI 评测**                | 三层测试防线（Vitest 单元集成 + `fast-check` 混沌属性测试 + **69/69** 真机 Playwright 功能追踪矩阵（`#193` 下线 `F9.16`，含 `F4.12` 流式生长虚影 / #201））+ **35 题 Golden / 105 题抗饱和扰动**无头 AI 评测 + **8 项定向变异探针**                                                                                |

---

## 30 秒快速上手

### 环境要求

- **Node.js**：`^22.12.0 || ^24.0.0 || >=26.0.0`（见 [package.json](package.json) 的 `engines`）
- **npm**：随 Node.js 自带
- **OpenSpec CLI**（参与规格驱动开发时可选）：`npm install -g @fission-ai/openspec@1.14.0`

```bash
npm install
```

### 方式一：零密钥本地体验（默认开发模式）

```bash
npm run dev
```

启动后访问 `http://localhost:5173` 直达全幅画布工作台。默认使用内置 `MockAgentRuntime`，无需任何 API 密钥即可通过破冰卡开启画布创作、模板与结构化场景生成、拖拽/选区/@ 上下文引用、流式虚影与原地回执、停手 2.5s 静默体检、批量删除红框保护、按轮次撤销与双标签页协同。

### 前端开发

工作台使用 Next.js App Router、React、TypeScript 与 Zustand。浏览器端按需加载画布，生产构建将应用导出到 `dist/`。本地预览运行 `npm run build && npm run preview`，默认访问 `http://127.0.0.1:8787`。开发时可用 `npm run dev -- --port 5300` 指定其他端口。开发入口会在回环地址上为 Node 服务分配临时端口，并转发 `/api/*` 和 `/ws/collab`。继续沿用已有的公开 `VITE_*` 配置，允许进入客户端的键见 `next.config.mjs`。

玻璃表面使用 [Liquid Glass React](https://github.com/LeonardSEO/liquid-glass-react)，按钮和工具栏组合 Base UI，选中反馈使用 Motion。Tailwind CSS 4 工具类使用 `tw:` 前缀，保留画布与主题的专用 CSS。支持 SVG 背景折射的浏览器可见透镜效果，其他浏览器使用磨砂降级。

### 方式二：应用内 30 秒接入真实大模型（推荐）

启动 `npm run dev` 或 `npm start` 后，**无需编辑 `.env` 文件，也无需重启服务**：

1. 点击侧栏 **「设置」** 或按 `Ctrl/Cmd+,` 打开 **「模型」** 子页；
2. 选择预设（**DeepSeek** / **OpenAI** / **Anthropic** / **OpenRouter** / **Ollama 本地** / **自定义**），填入 API Key（本地 Ollama 可留空）与目标模型；
3. 点击 **「测试连接」** 实时查看上游延迟与诊断结果；
4. 点击 **「保存并启用」** —— 配置立即由服务端以 `0600` 权限原子写入 `.data/provider-config.json`（已被 `.gitignore` 忽略），代理路由与当前工作台热切换为真实模型生效。

指令栏的模型菜单只显示各档案已启用的模型和离线演示。可在「设置 → 模型」添加服务商，从接口获取模型或手动添加，再点已启用的模型设为默认。

「设置 → 搜索」可独立关闭联网检索。自动模式会优先尝试已配置的搜索服务，失败时会将查询发送给 DuckDuckGo 或 Bing。需要限定检索服务时请选择具体引擎。

> **安全边界**：明文 API Key 永远不写入浏览器 `localStorage`、不进入前端产物；`GET /api/settings/providers` 仅返回脱敏掩码；`PUT` 写接口默认仅允许本机回环地址并具备防 CSRF / 跨源密钥隔离 / 云元数据 SSRF 拦截。

### 方式三：独立生产宿主与多人协同联机

一键构建前端静态资源（`dist/`）、编译独立 Node 服务端（`build/server/`）并启动同源生产宿主（默认监听 `0.0.0.0:8787`）：

```bash
npm start
```

独立服务端同端口托管前端页面、全套 `/api/*` 代理路由与 `/ws/collab` 协同中继。如需提前通过环境变量预设上游密钥（适用于 CI、无头评测或远端容器部署），可先复制环境模板：

```bash
cp .env.example .env
# 填入 OPENAI_API_KEY / OPENAI_BASE_URL（或 ANTHROPIC_API_KEY）与 VITE_AGENT_PROVIDER 后运行 npm start
```

### 方式四：Docker-Compose 一键部署（自包含运行）

内置多阶段 [Dockerfile](Dockerfile) 与 [docker-compose.yml](docker-compose.yml)，同源启动前端工作台、Node 服务端、SQLite 持久化卷（`./.data:/app/.data`）与智能体缓存（默认开启 `ENABLE_LLM_CACHE=1`），内置规则体检引擎与 `MockAgentRuntime` 可在零外部依赖下直接运行：

```bash
docker compose up -d --build
```

启动后访问 `http://localhost:8787`；如需在容器内联调本地开源大模型（Ollama），可开启可选 `local-llm` profile：

```bash
docker compose --profile local-llm up -d --build
```

#### 多人协同演示

- **本机双标签页**：访问 `http://localhost:5173`（或 `http://127.0.0.1:8787`）→ 点击画布顶栏「协同」切换开启并复制房间链接 → 在新标签页或无痕窗口打开带 `?room=...` 的链接即可实时联动（两标签页自动通过 `sessionStorage` 分配独立 `actorId`）。
- **局域网跨设备**：运行 `npm run dev:lan` 或 `npm start`，其他设备打开 `http://<宿主机IP>:<端口>/?room=<roomId>` 即可加入同一房间；前后端分离部署时可通过 `VITE_COLLAB_WS_URL` 指定中继地址。

---

## 系统架构

```mermaid
flowchart TB
    User["用户交互（8 套主题与专注工作台 / 底部统一指令栏选区 Chip 与快捷微调胶囊 / + @ / 上下文输入）"]
    Panel["AgentPanel & ContextComposerBar (src/agent/panel, src/app)"]
    Harness["AgentHarness（洋葱圈中间件 / 熔断 / 实时 Steering / 路由门禁）"]
    Runtime["AgentRuntime（Mock / OpenAI-compatible / Anthropic）"]
    Registry["ToolRegistry（双阶段 Schema + 语义校验 / dryRun / tempId）"]
    Server["同源 Node 服务端与 Next.js 开发代理（/api/* 代理 / 供应商热配置 / /ws/collab）"]
    Store["CanvasStore（归因事务流唯一写入口 / 结构不变量 / 冻结快照）"]
    Renderer["CanvasView（原生 SVG + 正交避让连线 + 归因着色）"]
    Collab["CanvasCollabClient（Kulkarni HLC + 元素级 LWW 收敛）"]

    User --> Panel
    User --> Store
    Panel --> Harness
    Harness --> Runtime
    Runtime -- "/api/openai/* | /api/anthropic/*" --> Server
    Panel -- "GET/PUT /api/settings/providers & /test" --> Server
    Harness --> Registry
    Registry -- "/api/embeddings | /api/web-search | /api/image* | /api/vision" --> Server
    Registry -- "AttributedTransaction" --> Store
    Store --> Renderer
    Store <--> Collab
    Collab <-- "/ws/collab" --> Server
```

### 关键设计亮点

1. **单一写入路径与归因事务流**：所有人工编辑、Agent 工具改写、远端协作者增量与逆向撤销均封装为不可变 `AttributedTransaction`，经 `CanvasStore.applyTransaction` 原子校验 `checkStructureInvariants` 后落库；任一操作非法整批回滚，零脏状态。
2. **上下文预算与精确注入**：`src/agent/context/build.ts` 按预算组装 `summary` / `selected` / `mentioned`（`@` 提及节点）/ `nearby` / `elementIndex` / `history` / `omitted`；压缩裁剪按信息损失从小到大逐级执行，始终完整保留当前选区与 `@` 提及元素。
3. **可控安全护栏**：
   - **运行中 Steering**：Agent 执行期间无需强行中止，输入纠偏指令即可排队注入下一推理步（Anthropic 协议自动合并相邻 `tool_result` 与 Steering `user` 消息防止 400）；
   - **批量删除保护**：非高危工具默认自动落库；当 `delete_elements` 经 `dryRun` 预估实际删除元素（含场景子元素与级联连线）达到 `>= 3` 个时，就地渲染并集红框与确认条（捕获阶段隔离可编辑输入区 `Enter`）；
   - **不可信输入隔离与 SSRF 防护**：网页检索与本地 OCR 文本显式标记为不可信资料；图片代理、联网搜索与供应商配置探测均拦截私网/环回/云元数据地址及带凭据 URL。

---

## 质量保障与无头 AI 评测体系

项目内置三层自动化测试防线与无头 AI 工作流评测套件（详见 [docs/QA-AND-EVAL-FRAMEWORK.md](docs/QA-AND-EVAL-FRAMEWORK.md)）：

| 层次                        | 覆盖内容                                                                                                                                                                               | 执行命令                                                      |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| **L1 · 单元/集成 + 覆盖率** | Vitest（`node` + `jsdom` 双环境）+ V8 内核分支覆盖率                                                                                                                                   | `npm test` / `npm run test:coverage`                          |
| **L2 · 混沌属性测试**       | `fast-check` 随机混编创建/修改/连线/按轮次撤回不变量验证 & 多副本乱序协同 LWW 收敛验证（含反例种子固化）                                                                               | 随 `npm test` 自动执行                                        |
| **L3 · 真机 Chromium E2E**  | 连接真实独立生产宿主运行 F1 ~ F9 共 **69/69（100%）** 功能追踪矩阵 + Repro 回归回放                                                                                                    | `npm run test:matrix` / `npm run test:e2e`                    |
| **无头 AI 工作流评测**      | 纯 Node 组装真实 Store + ToolRegistry + Harness，四层评分器（G1 执行自纠 / G2 规则健康分 / G3 轨迹与零误伤 / G4 可选 Rubric），覆盖 W1~W6 **36 道 Golden** 与 **108 道抗饱和扰动压测** | `npm run eval:mock` / `npm run eval:perturb` / `npm run eval` |
| **定向变异探针审计**        | 对 8 项核心安全与算法守卫（`M1`~`M8`）实施定向变异，验证断言 **8/8（100%）击杀**                                                                                                       | `npm run test:gaps`                                           |

---

## 环境变量说明

完整模板见 [.env.example](.env.example)。`VITE_*` 变量会进入前端编译产物，**严禁在 `VITE_*` 中存放任何 API 密钥**。

> **优先级说明**：通过应用内设置弹窗保存的 `.data/provider-config.json` 配置会在服务端实时覆盖同名环境变量，并立即热生效；未在应用内配置时回退读取 `.env` 环境变量。

| 变量名                                                               | 作用域 | 默认值                              | 说明                                                                                                       |
| -------------------------------------------------------------------- | ------ | ----------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `VITE_AGENT_PROVIDER`                                                | 客户端 | `mock`                              | 默认运行模式：`mock` \| `openai-compatible` \| `anthropic`                                                 |
| `VITE_AGENT_MODEL`                                                   | 客户端 | 空                                  | 默认模型名称（如 `deepseek-chat`、`gpt-4o`、`claude-sonnet-4-20250514`）                                   |
| `VITE_AGENT_BASE_URL`                                                | 客户端 | `/api/openai`                       | 客户端同源代理前缀                                                                                         |
| `VITE_AGENT_CONTEXT_WINDOW` / `VITE_AGENT_OUTPUT_TOKENS`             | 客户端 | 按模型解析                          | 可选上下文窗口与单轮输出 token 预算覆盖                                                                    |
| `VITE_AGENT_IMAGE_MODE`                                              | 客户端 | `local`                             | 附件图片策略：`local`（本地像素摘要与可选 OCR）\| `native`（原生图片块）                                   |
| `VITE_AGENT_OCR` / `VITE_AGENT_OCR_LANG`                             | 客户端 | 启用 / `eng+chi_sim`                | 浏览器端 `tesseract.js` 本地 OCR（**默认启用**，设为 `off` 关闭；语言包与自托管资源路径见 `.env.example`） |
| `VITE_AGENT_SEARCH_MODE`                                             | 客户端 | `keyword`                           | 元素检索模式：`keyword` \| `semantic` \| `hybrid`（异常自动降级 `keyword`）                                |
| `VITE_COLLAB_WS_URL`                                                 | 客户端 | 同源 `/ws/collab`                   | 自定义协同 WebSocket 中继完整地址                                                                          |
| `OPENAI_API_KEY` / `OPENAI_BASE_URL`                                 | 服务端 | 空 / `https://api.openai.com/v1`    | OpenAI 兼容上游密钥与地址（DeepSeek、OpenRouter、Ollama 等）                                               |
| `ANTHROPIC_API_KEY` / `ANTHROPIC_BASE_URL`                           | 服务端 | 空 / `https://api.anthropic.com/v1` | Anthropic 上游密钥与地址                                                                                   |
| `ALLOW_REMOTE_PROVIDER_CONFIG`                                       | 服务端 | `0`（关闭）                         | 设为 `1` 时允许非回环远端地址调用 `PUT /api/settings/providers`（仅限受控内网）                            |
| `WEB_SEARCH_BASE_URL` / `WEB_SEARCH_MODEL`                           | 服务端 | 复用上游 / `deepseek-chat`          | 联网搜索代理上游地址与模型                                                                                 |
| `COMFYUI_BASE_URL` / `COMFYUI_WORKFLOW_PATH` / `GENERATED_ASSET_DIR` | 服务端 | 空 / 空 / `.data/generated`         | 可选本机 ComfyUI 生图服务、API workflow JSON 与资产缓存目录                                                |
| `VISION_API_KEY` / `VISION_BASE_URL` / `VISION_MODEL`                | 服务端 | 空                                  | 可选远程 VLM 视觉参考分析配置                                                                              |
| `EMBEDDING_API_KEY` / `EMBEDDING_BASE_URL` / `EMBEDDING_MODEL`       | 服务端 | 空                                  | 可选向量语义检索配置                                                                                       |
| `HOST` / `PORT` / `STATIC_DIR`                                       | 服务端 | `0.0.0.0` / `8787` / `dist`         | 独立 Node 服务端监听地址、端口与静态构建产物目录                                                           |
| `AGENTIC_DB_PATH`                                                    | 服务端 | `.data/agentic-canvas.db`           | SQLite 持久化数据库文件路径（测试隔离支持 `:memory:`）                                                     |
| `ENABLE_LLM_CACHE`                                                   | 服务端 | 关闭                                | 设为 `1` 时启用基于 SQLite 的大模型代理响应缓存，并返回 `X-Agentic-Cache` 响应头                           |

---

## 目录结构

```text
agentic-canvas/
├─ docs/                      # 架构、安全、QA/评测、验收演示与协作文档
├─ openspec/                  # OpenSpec 主规格库（specs/）与归档记录（changes/archive/）
├─ e2e/                       # Playwright 真机 E2E 规格、69 项功能追踪矩阵与 Repro 回归包
├─ evals/                     # 无头 AI 工作流评测框架、35 题 Golden、扰动引擎与四层评分器
├─ scripts/                   # 功能矩阵校验与定向变异探针审计脚本
├─ src/
│  ├─ shared/                 # 公共数据模型、HLC、几何库、工具协议与 AgentRuntime 冻结接口
│  ├─ canvas/                 # Headless Store、结构不变量、归因引擎、SVG 渲染、手势交互、场景排版与 LWW 协同客户端
│  ├─ agent/                  # 多供应商 Runtime、DSH 风格 Harness/中间件、上下文构建、技能目录、会话恢复与对话面板
│  ├─ tools/                  # ToolRegistry 唯一执行入口、Schema/语义校验、内置画布/场景/搜索工具与离线规则体检引擎
│  ├─ server/                 # 独立 Node 宿主、应用内供应商配置热管理、/api/* 安全代理与 /ws/collab 房间中继
│  └─ app/                    # 应用组装层、8 套主题工作台、多服务商设置、专注模式、设置弹窗、多画布管理与按轮次撤销
├─ .env.example               # 环境变量配置模板
├─ AGENTS.md                  # 团队与 AI Agent 协作工作指引
├─ playwright.config.ts       # Playwright 真机 E2E 配置
├─ app/                       # Next.js App Router 入口、元数据与 Tailwind 主题
├─ src/ui/                    # Liquid Glass React、Base UI、Motion 共享控件
├─ next.config.mjs            # 开发代理与生产静态导出
├─ scripts/dev.mjs            # 启动 Next 与同源 Node API、WebSocket
└─ package.json
```

---

## 常用开发与校验命令

CI 门禁实际执行顺序：`lint` → `format:check` → `typecheck` → `test` → `eval:mock` → `build` + `build:server` → `test:matrix` → Playwright E2E（见 [.github/workflows/ci.yml](.github/workflows/ci.yml)）。本地提交 PR 前至少跑完 `lint` / `format:check` / `typecheck` / `test` / `build`。

| 命令                                                      | 用途                                                                                             |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `npm run dev` / `npm run dev:lan`                         | 启动本地 / 局域网开发服务器（含 `/api/*` 与 `/ws/collab` 中间件）                                |
| `npm start`                                               | 构建前后端并启动独立 Node 生产宿主（默认 `0.0.0.0:8787`）                                        |
| `npm run lint`                                            | ESLint 静态检查（零错误通过）                                                                    |
| `npm run format:check`                                    | Prettier 格式检查（`npm run format` 自动格式化）                                                 |
| `npm run typecheck`                                       | 前端（`tsconfig.json`）、服务端（`tsconfig.server.json`）与 QA（`tsconfig.qa.json`）全量类型检查 |
| `npm test`                                                | Vitest 单次全量测试（含 `fast-check` 混沌属性测试）                                              |
| `npm run test:coverage`                                   | 采集核心模块 V8 分支覆盖率                                                                       |
| `npm run test:matrix`                                     | 校验真机 E2E 69/69 功能追踪矩阵 100% 绑定                                                        |
| `npm run test:e2e`                                        | 构建生产宿主并运行完整 Playwright 真机 Chromium E2E                                              |
| `npm run test:gaps`                                       | 运行覆盖率缺口分析与 8 项定向变异探针击杀审计                                                    |
| `npm run eval:mock` / `npm run eval:perturb`              | 运行 35 题离线无头 AI 评测 / 105 题抗饱和扰动压测                                                |
| `npm run build` / `npm run build:server`                  | 分别构建前端静态资源（`dist/`）与独立 Node 服务端（`build/server/`）                             |
| `npx @fission-ai/openspec@1.14.0 validate --all --strict` | OpenSpec 全量规格与变更严格校验                                                                  |

---

## 文档导航

- **架构与核心设计**：[docs/AGENT-ARCHITECTURE.md](docs/AGENT-ARCHITECTURE.md)
- **工具协议、安全护栏与离线规则引擎**：[docs/TOOLS-AND-SAFETY.md](docs/TOOLS-AND-SAFETY.md)
- **全功能测试与无头 AI 评测质量框架**：[docs/QA-AND-EVAL-FRAMEWORK.md](docs/QA-AND-EVAL-FRAMEWORK.md)
- **多供应商 Runtime 动态规划与一致性验证**：[docs/B-RUNTIME-AND-PARITY.md](docs/B-RUNTIME-AND-PARITY.md)
- **语义检索与多人协同历史总结**：[docs/B-SEARCH-AND-COLLAB-SUMMARY.md](docs/B-SEARCH-AND-COLLAB-SUMMARY.md)
- **验收标准核查与三幕演示脚本**：[docs/M4-ACCEPTANCE-AND-DEMO.md](docs/M4-ACCEPTANCE-AND-DEMO.md)
- **课题任务基准与团队分工**：[docs/PROJECT_BRIEF.md](docs/PROJECT_BRIEF.md) · [docs/TEAM_PLAN.md](docs/TEAM_PLAN.md)
- **课程设计交付文档**：[UML 2.x 建模](docs/course/UML-MODELING.md) · [16 章实验报告](docs/course/COURSE-REPORT.md) · [汇报 PPT (12 页)](docs/course/Agentic-Canvas-汇报PPT.pptx) · [团队贡献量模板](docs/course/TEAM-CONTRIBUTION-TEMPLATE.csv)
- **AI 与团队协作工作指引**：[AGENTS.md](AGENTS.md)
