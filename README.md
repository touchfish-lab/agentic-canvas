# Agentic Canvas

**在同一张可编辑画布上，与 AI Agent 实时共创。**

输入“画一张火箭发射流程图”，再选中其中一个节点让 AI 改名、上色；每轮改动都会通过统一工具协议校验后落盘，保留完整的工具执行回执，并支持按轮次单独撤回而不破坏你的手工编辑。

[![观看 90 秒《连笔》产品演示：真实模型实录、鱼骨图、思维导图与八套主题](docs/media/cover.jpg)](docs/media/showcase.mp4)

**[观看 90 秒《连笔》](docs/media/showcase.mp4)** · **[25 秒无剪辑实录](docs/media/live.mp4)** · **[课程设计项目报告](docs/PROJECT-REPORT.md)** · **[答辩汇报方案](docs/PRESENTATION.md)** · **[下载验收包与 48 份画布](https://github.com/touchfish-lab/agentic-canvas/releases/tag/course-design-2026-12-20)** · **[六项验收指南](docs/ACCEPTANCE.md)** · **[全部文档](docs/README.md)**

---

## 核心能力

- **零白板库自研 SVG 画布**：不依赖 tldraw、Excalidraw、react-flow 或 konva；自研文本、6 类几何图形、图片、正交避让连线与结构化场景（`scene`）5 类元素模型、LOD 语义缩放、8 套声明式主题及 PNG / SVG / JSON 导出。
- **选区感知与可控上下文**：画布快照向模型提供元素 ID、位置、连线与选中态；支持画布点击选区与 `@` 引用消除同名歧义，大画布自动执行上下文预算裁剪、早期对话摘要压缩，以及语义 / 关键词降级检索。
- **统一工具协议与结构化建图**：内置 **16 个** Provider 无关工具，涵盖增删改连、自动整理、结构化建图（思维导图 / 鱼骨图 / 产品脑图 / 时间轴 / 甘特图 / 对照表 / 时序图）、画布检索与 5 类离线规则体检。模型负责语义决策，本地引擎负责布局与约束校验。
- **安全护栏与人机可控**：参数 Schema + 结构不变量逐层校验（单笔失败零脏写）；删除 `≥ 3` 已有元素（含级联影响）或受保护选区前触发 `dryRun` 原地红框确认；支持运行中实时纠偏（Steering）、基于真实事务的改动回执与按 `episode` 精准撤回。
- **多供应商切换 + SQLite 持久化 + 多人协同**：原生支持 OpenAI 兼容接口、Anthropic 接口与离线 Mock 运行时；同源 Node 服务提供代理、SQLite 持久化、可选 LLM 响应缓存，以及基于 `/ws/collab` 与 `(HLC, actorId)` LWW 收敛的实时多人协同。

---

## 真实模型运行效果

以下画面均取自生产构建下连接真实大模型的实际渲染结果（详见证据与耗时记录：[项目报告](docs/PROJECT-REPORT.md) · [复验记录](docs/VERIFICATION.md)）：

| 首轮一句话生成（`create_elements`）                                  | 选中节点原位改写（`update_elements`）                                                       |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| ![首轮生成的火箭发射流程图](docs/assets/acceptance/rocket-first.jpg) | ![第二轮仅修改选中节点「点火」为橙色「引擎点火」](docs/assets/acceptance/rocket-second.jpg) |
| **结构化鱼骨图（`create_scene` · `fishbone`）**                      | **多分支思维导图（`create_scene` · `mindmap`）**                                            |
| ![次日留存率下降分析鱼骨图](docs/assets/acceptance/fish.jpg)         | ![AI 播客剪辑工具冷启动思维导图](docs/assets/acceptance/mind.jpg)                           |

> 导入 [Release 画布包](https://github.com/touchfish-lab/agentic-canvas/releases/tag/course-design-2026-12-20) 中的任意 JSON 后，所有节点与连线均可继续拖拽、改字、切换八套主题并撤回。影片中的镜头推拉、指针强调与全景拼接属于后期剪辑，真实等待与操作过程见 [25 秒连续实录](docs/media/live.mp4) 与 [演示说明](docs/DEMO.md)。

---

## 系统架构

系统采用**单一写入路径 + 归因事务流**设计：用户手工编辑、Agent 工具执行与远端协同增量均封装为 `AttributedTransaction` 提交到 `CanvasStoreImpl`，模型不直接接触 DOM 或底层存储。

```mermaid
flowchart LR
    UI["Canvas-First 工作台<br/>选区 / @引用 / 对话面板"] --> Harness["AgentHarness<br/>洋葱中间件 · 熔断 · Steering"]
    Store["CanvasStoreImpl<br/>归因事务流 · 结构不变量"] --> Ctx["上下文快照<br/>预算裁剪 · 历史压缩 · 检索"]
    Ctx --> Harness
    Harness <--> Runtime["AgentRuntime<br/>OpenAI 兼容 / Anthropic / Mock"]
    Runtime <--> Proxy["同源 Node 代理<br/>密钥隔离 · SQLite 缓存"]
    Harness --> Registry["ToolRegistry (16 工具)<br/>Schema 校验 · dryRun 预演"]
    Registry -->|原子归因事务| Store
    Store --> View["自研 SVG 渲染与局部布局"]
    Store --> Undo["改动回执 · 按轮撤回"]
    Store <--> Persist["SQLite 持久化 · /ws/collab 协同"]
```

- **自研核心**：画布数据模型与状态机（[src/canvas/](src/canvas/)）、Agent 运行时与中间件（[src/agent/](src/agent/)）、工具协议与规则体检引擎（[src/tools/](src/tools/)）、同源宿主与 SQLite 持久层（[src/server/](src/server/)）。
- **三方基础能力**：React 19 / Radix UI / Zustand 用于界面与订阅容器；Tesseract.js 用于可选图片 OCR；大模型推理与联网搜索由用户配置的外部服务提供。完整架构与接口边界见 [架构与上下文](docs/AGENT-ARCHITECTURE.md) 和 [工具协议与安全边界](docs/TOOLS-AND-SAFETY.md)。

---

## 快速开始

推荐与 CI 一致的 **Node.js 24** 和 npm（支持版本范围见 [package.json](package.json)）。

### 1. 本地开发（含 Mock 离线体验）

```sh
git clone https://github.com/touchfish-lab/agentic-canvas.git
cd agentic-canvas
npm ci
npm run dev
```

打开终端提示的地址（默认 [http://localhost:5173](http://localhost:5173)）。无需 API 密钥即可手工编辑画布；在 Mock 模式下输入“生成示例流程图”可离线体验完整工具调用与回执链路。

### 2. 接入真实大模型

1. 在工作台侧栏打开 **设置 → 模型**，选择服务商预设（OpenAI 兼容或 Anthropic），填写 Base URL、模型 ID 与 API 密钥。
2. 点击 **测试连接** → **保存并启用**，确认输入区切换为在线模型。
3. 选择支持 Tool Calling 的模型，按 [现场验收指南](docs/ACCEPTANCE.md) 执行生成、选区改写、改动回执核对与按轮撤回。

> 凭据仅保存在服务端 `.data/provider-config.json`（默认仅允许本机回环写入），不会提交到仓库。环境变量、搜索与视觉配置详见 [运行与配置](docs/SETUP.md) 和 [.env.example](.env.example)。

### 3. 生产服务与容器部署

```sh
# 方式 A：独立 Node 生产服务（同源托管静态页面、API、SQLite 与协同中继）
HOST=127.0.0.1 npm start
# 默认监听 http://127.0.0.1:8787，健康检查：/api/health、/api/db/health

# 方式 B：Docker Compose 一键启动（可选 --profile local-llm 拉起 Ollama）
docker compose up -d --build
```

---

## 质量保障与验证

项目在本地与 [GitHub Actions CI](.github/workflows/ci.yml) 中维护了完整的多层验证门禁：

```sh
npx playwright install chromium
npm run verify
npx -y @fission-ai/openspec@1.14.0 validate --all --strict
```

| 验证层           | 命令                                                                                | 说明                                                                            |
| ---------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| 静态与文档检查   | `npm run lint` · `npm run format:check` · `npm run typecheck` · `npm run test:docs` | ESLint、Prettier、三套 TSConfig 与现行文档链接/脚本检查                         |
| 单测与属性测试   | `npm test`                                                                          | Vitest（含 `fast-check` 混沌属性测试，3,277 项通过，默认跳过 1 项付费在线测试） |
| 无头 AI 评测     | `npm run eval:mock` · `npm run eval:perturb`                                        | 35 道 6 类工作流基准（35/35，均值 96.7，选区零误伤 100%）与 105 道扰动题        |
| 矩阵、回执与 E2E | `npm run test:matrix` · `npm run test:receipts` · `npm run test:e2e`                | 70/70 功能追踪矩阵、635 项回执断言与 328 项 Chromium 端到端用例                 |

详细命令拆分、联网测试与单次实测环境见 [测试与评测指南](docs/QA-AND-EVAL-FRAMEWORK.md) 与 [交付复验记录](docs/VERIFICATION.md)。

---

## 文档与交付导航

本项目面向「实现一个支持 AI Agent 协作的智能画布产品」课程设计课题交付，全部核心文档如下：

| 阅读目的                   | 文档入口                                                                                                                                                                                                                            |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 课程设计项目说明与交付总览 | [课程设计项目报告](docs/PROJECT-REPORT.md) · [答辩汇报方案](docs/PRESENTATION.md) · [原始课题要求](docs/PROJECT_BRIEF.md) · [Release 验收包](https://github.com/touchfish-lab/agentic-canvas/releases/tag/course-design-2026-12-20) |
| 现场演示与逐项验收         | [六项现场验收](docs/ACCEPTANCE.md) · [《连笔》分镜与复演输入](docs/DEMO.md) · [交付复验记录](docs/VERIFICATION.md)                                                                                                                  |
| 架构、协议与运行指南       | [架构与上下文](docs/AGENT-ARCHITECTURE.md) · [工具协议与安全边界](docs/TOOLS-AND-SAFETY.md) · [运行与配置](docs/SETUP.md)                                                                                                           |
| 源码地图与协作规范         | [仓库导览](docs/README.md) · [AI 协作与开发指引](AGENTS.md) · [OpenSpec 规格库](openspec/specs/) · [历史里程碑与截图](docs/history/README.md)                                                                                       |
