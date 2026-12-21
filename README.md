<div align="center">

# Agentic Canvas

**面向人机实时共创的开源智能画布**

让 AI 真正读懂画布选区、通过统一工具协议受控改图，并支持基于真实事务的改动回执与按轮撤回。

[![CI](https://github.com/touchfish-lab/agentic-canvas/actions/workflows/ci.yml/badge.svg)](https://github.com/touchfish-lab/agentic-canvas/actions/workflows/ci.yml)
![Node.js](https://img.shields.io/badge/Node.js-22%2B%20%7C%2024%20LTS-339933?logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![SQLite](https://img.shields.io/badge/Storage-node%3Asqlite-003B57?logo=sqlite&logoColor=white)
![WebSocket](https://img.shields.io/badge/Collab-WebSocket%20HLC%2FLWW-111827)

[快速开始](#快速开始) · [核心特性](#核心特性) · [实际效果](#实际运行效果) · [模型生态](#模型生态与配置) · [系统架构](#系统架构与目录结构) · [开发与测试](#开发与质量门禁) · [全部文档](docs/README.md)

</div>

https://github.com/user-attachments/assets/6b327320-4f70-4037-a749-1bbac9f6a587

<div align="center">

[在线观看 90 秒演示](https://github.com/user-attachments/assets/6b327320-4f70-4037-a749-1bbac9f6a587) · [在线观看 25 秒无剪辑录屏](https://github.com/user-attachments/assets/b0a8ea84-d84a-4e59-bad2-f5c3025c46d0) · [分镜与推荐提示词](docs/DEMO.md)

</div>

---

## 为什么选择 Agentic Canvas？

传统白板只能纯手工拖拽，对话式 AI 生成的图表往往是一张无法局部修改的静态图片或脆弱的代码块。Agentic Canvas 将 **自研可编辑画布** 与 **受控 Agent 工具链路** 融合在同一份文档状态机中：

| 痛点场景                 | 传统白板 / 静态 AI 生图                                | Agentic Canvas                                                                 |
| ------------------------ | ------------------------------------------------------ | ------------------------------------------------------------------------------ |
| **一句话起稿与继续编辑** | AI 输出静态 PNG 或大段代码，改一个字就得重新生成       | 模型输出语义结构，本地引擎排版落盘，所有节点与连线随时可拖、可改、可导出       |
| **精准修改同名节点**     | 靠纯文字描述“把第二个点火改橙色”，模型极易误改其他元素 | 画布点选与 `@` 引用直传元素 ID 与邻近关系，原位改写零误伤                      |
| **AI 误改与高风险删除**  | 批量误删难以复原，撤回还会冲掉用户随后补写的内容       | `dryRun` 级联删除确认、结构不变量防脏写、改动回执与按轮次（`episode`）精准撤回 |
| **多端协作与数据安全**   | 仅存浏览器本地容易丢失，API Key 暴露风险高             | 同源 Node 代理隔离密钥、`node:sqlite` 持久化、`/ws/collab` 多人实时协同与归因  |

---

## 核心特性

### 1. 零白板库自研 SVG 画布

- **完整对象模型**：原生支持文本、6 种几何图形、图片、正交避让连线与结构化场景（`scene`）5 类元素，以及 LOD 多级语义缩放。
- **8 套声明式视觉主题**：一键切换且不改变图元结构——浅色系（`素雅清墨`、`素纸暖墨`、`纸墨排版`、`日系文具便利贴`）与深色/特色系（`墨韵深灰`、`深夜书房`、`纯黑剧场`、`经典青晒蓝图`）。
- **多格式互操作**：支持 Mermaid 双向转换，以及 PNG / SVG / JSON 导入导出。

### 2. 选区感知与受控上下文

- **精准指代消歧**：上下文快照自动携带元素 ID、几何坐标、连线拓扑与当前选中态，配合画布点选与输入框 `@` 引用锁定目标范围。
- **大画布上下文治理**：面对大规模画布与长对话，内置上下文预算裁剪（`pruner`）、早期对话摘要压缩（`compaction`），以及支持自动降级为关键词匹配的语义/混合元素检索。

### 3. 模型决策语义，本地引擎排版（16 个内置工具）

- **结构化场景生成**：`create_scene` 原生支持 6 类结构化模板——思维导图（`mindmap`：左右双翼 / 向右树形 / 鱼骨归因 / 组织架构）、产品结构脑图（`product-mindmap`）、时间轴（`timeline`）、甘特图（`gantt`）、产品对比表（`comparison-table`）与时序图（`sequence`），其余图表可由基础图元与连线自由组合。
- **离线规则体检**：内置 5 类零延迟画布诊断（孤立节点、内容重复、层级异常、元素重叠、未命名图形），可一键交给 Agent 修复。

<details>
<summary>点击展开全部 16 个内置工具清单</summary>

| 分类           | 工具名称                                                                    | 职责                                       |
| -------------- | --------------------------------------------------------------------------- | ------------------------------------------ |
| **画布编辑**   | `create_elements`、`update_elements`、`connect_elements`、`delete_elements` | 批量创建、原位属性更新、有向连线、级联删除 |
| **排版与场景** | `arrange_elements`、`create_scene`、`reflow_scene`                          | 选区自动整理、结构化场景生成、已有场景重排 |
| **理解与诊断** | `search_elements`、`inspect_canvas`、`summarize_canvas_history`             | 元素检索、规则引擎体检、历史归因总结       |
| **联网研究**   | `web_search`、`research_web`、`research_brief`                              | 实时网页检索与结构化资料摘录               |
| **视觉与图像** | `analyze_reference`、`generate_image`、`environment_image`                  | 参考图解析、文生图与环境配图               |

</details>

### 4. 安全边界与人机可控

- **三层写入防线**：ToolRegistry JSON Schema 校验 → 处理器目标与字段校验（含同轮 `tempId` 解析）→ Store 提交前结构不变量检查，单笔事务失败整批拒绝、零脏状态。
- **高风险操作拦截**：删除涉及 `≥ 3` 已有元素（含级联连线与子元素）或受保护选区时，先通过 `dryRun` 预演范围并在画布原地弹窗确认（30 秒未确认自动取消）。
- **实时纠偏与按轮撤回**：支持推理过程中补充指令（Steering）或随时中断；改动回执严格基于实际提交的归因事务生成，按 `episode` 撤回前自动检测人工后续编辑冲突。

### 5. 同源全栈与多人实时协同

- **开箱即用持久层**：基于 Node.js 内置 `node:sqlite` 持久化多画布会话、归因事务流与 Agent 事件，并可选开启 SQLite 级 LLM 响应缓存（`ENABLE_LLM_CACHE=1`）。
- **实时协同与归因**：通过 `/ws/collab` 轻量中继与 `(HLC, actorId)` 元素级 LWW 仲裁实现多端收敛，清晰区分本地用户、AI Agent 与远端协作者的操作来源。

---

## 实际运行效果

以下截图均来自生产构建连接真实大模型的实际渲染结果，画布中的所有节点与连线均可继续编辑：

### 一句话生成 → 选中节点原位改写

- **Turn 1**：`画一张火箭发射流程图，横向依次连接倒计时、点火、级间分离、入轨。`
- **Turn 2**（选中「点火」）：`把选中节点改名为「引擎点火」，填充橙色。`

| Turn 1 · `create_elements` 生成可编辑流程                       | Turn 2 · `update_elements` 仅改选中节点（支持一键撤回此轮）                        |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| ![Turn 1 火箭发射流程图](docs/assets/showcase/rocket-first.jpg) | ![Turn 2 选中节点改名为引擎点火并填充橙色](docs/assets/showcase/rocket-second.jpg) |

### 复杂结构化图表与多主题渲染

| `create_scene` · `fishbone`（鱼骨归因分析）            | `create_scene` · `mindmap`（多分支思维导图）                    |
| ------------------------------------------------------ | --------------------------------------------------------------- |
| ![次日留存率下降鱼骨图](docs/assets/showcase/fish.jpg) | ![AI 播客剪辑工具冷启动思维导图](docs/assets/showcase/mind.jpg) |

> 宣传片中的镜头推拉、指针强调与全景拼接属于后期剪辑；完整的无剪辑真实模型输入、等待、选中改写与撤回过程可直接展开下方原速实录，或在 [演示说明](docs/DEMO.md) 中查看。

<details>
<summary>点击展开：在线观看 25 秒无剪辑真实模型操作实录（原速）</summary>

https://github.com/user-attachments/assets/b0a8ea84-d84a-4e59-bad2-f5c3025c46d0

</details>

---

## 快速开始

### 环境要求

- **Node.js 24 LTS**（支持范围 `^22.12.0 || ^24.0.0 || >=26.0.0`，见 [package.json](package.json)）与 `npm`

### 方式一：本地开发（零密钥即可体验）

```sh
git clone https://github.com/touchfish-lab/agentic-canvas.git
cd agentic-canvas
npm ci
npm run dev
```

访问终端输出地址（默认 [http://localhost:5173](http://localhost:5173)）。无需配置 API Key 即可完整体验自研画布编辑；在默认的 **Mock 模式** 下输入“生成示例流程图”可离线走通工具调用、回执与撤回链路。

### 方式二：独立 Node 生产服务

```sh
HOST=127.0.0.1 npm start
```

自动构建前端与服务端产物，默认在 [http://127.0.0.1:8787](http://127.0.0.1:8787) 同源托管 Web 界面、模型代理、SQLite 接口与 WebSocket 协同中继。可通过健康检查接口确认状态：

```sh
curl -fsS http://127.0.0.1:8787/api/health
curl -fsS http://127.0.0.1:8787/api/db/health
```

### 方式三：Docker Compose 一键部署

```sh
# 启动独立全栈服务（数据卷挂载至 ./.data）
docker compose up -d --build

# 可选：同时拉起本地 Ollama 容器
docker compose --profile local-llm up -d --build
```

---

## 模型生态与配置

### 支持的服务商协议

| 预设 / 协议     | 典型服务                                                  | 说明                                                       |
| --------------- | --------------------------------------------------------- | ---------------------------------------------------------- |
| **OpenAI 兼容** | OpenAI、DeepSeek、Google Gemini、OpenRouter、阿里云百炼等 | 任意支持 Function Calling 的 `/v1` 兼容接口                |
| **Anthropic**   | Claude 系列及兼容网关                                     | 原生 `tool_use` 协议适配                                   |
| **本地模型**    | Ollama（`http://127.0.0.1:11434/v1`）                     | 无需 API Key，支持 `qwen2.5`、`deepseek-r1`、`llama3.3` 等 |
| **离线内置**    | Mock Runtime                                              | 零网络、零费用，用于本地开发与确定性回归                   |

### 应用内热配置（推荐，无需重启）

1. 在工作台侧栏打开 **设置 → 模型**，选择对应服务商预设。
2. 填写 Base URL、模型 ID 与 API 密钥（本地 Ollama 留空密钥即可）。
3. 点击 **测试连接** → **保存并启用**，确认底部输入区已切换到目标在线模型。

> 安全边界：配置与密钥仅持久化在服务端 `.data/provider-config.json`（默认限制本机回环写入），前端仅接收脱敏状态；如需通过环境变量配置模型、联网搜索、向量检索或图像能力，请复制 [.env.example](.env.example) 为 `.env`，详见 [运行与配置指南](docs/SETUP.md)。

---

## 系统架构与目录结构

系统以 **单一写入路径 + 归因事务流（`AttributedTransaction`）** 为核心中枢，彻底隔离模型推理、工具校验、画布存储、界面渲染与多端同步：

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

```text
agentic-canvas/
├── src/
│   ├── shared/          # 跨模块契约：元素模型、归因事务、工具协议、几何计算
│   ├── canvas/          # 自研画布引擎：Store、结构不变量、SVG 渲染、布局、Mermaid、协同客户端
│   ├── agent/           # Agent 内核：多供应商 Runtime、Harness 中间件、上下文预算、检索、会话与回执
│   ├── tools/           # ToolRegistry、Schema 校验、16 个内置工具与 5 类离线诊断规则引擎
│   ├── server/          # 独立 Node 宿主：供应商代理、SQLite 持久层与缓存、/ws/collab 房间中继
│   └── app/             # Canvas-First 工作台、8 套主题预设、配置中心与撤销编排
├── e2e/                 # Playwright 端到端测试与 70 项功能追踪矩阵
├── evals/               # 无头 AI 工作流评测框架（35 题基准 + 105 题扰动）
├── scripts/             # 文档链接校验、功能矩阵校验与变异探针脚本
├── openspec/            # OpenSpec 规格库与变更记录
└── docs/                # 架构、安全、部署、演示与评测文档
```

---

## 技术栈

| 层面             | 技术选型                                                                                  |
| ---------------- | ----------------------------------------------------------------------------------------- |
| **前端界面**     | React 19、TypeScript 6（严格模式）、Vite 8、Tailwind CSS 4、Radix UI、Motion、Zustand     |
| **画布引擎**     | 100% 自研 SVG 渲染器、正交路由、声明式结构化布局与归因事务状态机                          |
| **服务端与存储** | Node.js 原生 HTTP / WebSocket、内置 `node:sqlite`（WAL + 外键约束）                       |
| **外围能力**     | Tesseract.js（可选本地图片 OCR）、可插拔 OpenAI / Anthropic / Embedding / Web Search 网关 |
| **工程与质量**   | ESLint、Prettier、Vitest 5、fast-check、Playwright、OpenSpec、Docker Multi-stage          |

---

## 开发与质量门禁

仓库通过多层自动化门禁守护每次变更（CI 配置见 [.github/workflows/ci.yml](.github/workflows/ci.yml)）：

```sh
# 静态检查与文档校验
npm run lint && npm run format:check && npm run typecheck && npm run test:docs

# 单元测试、混沌属性测试与无头 AI 评测
npm test
npm run eval:mock
npm run eval:perturb

# 两端构建、功能矩阵与完整验证（含 Chromium E2E）
npx playwright install chromium
npm run verify
npx -y @fission-ai/openspec@1.14.0 validate --all --strict
```

| 校验层             | 覆盖范围                                                             | 命令                                                                                |
| ------------------ | -------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| **静态与文档**     | ESLint（零错误）、Prettier、三套 TSConfig、Markdown 本地链接与脚本名 | `npm run lint` · `npm run format:check` · `npm run typecheck` · `npm run test:docs` |
| **单元与属性测试** | 前端/服务端/工具单测 + `fast-check` 随机混编撤销与多副本乱序协同收敛 | `npm test`                                                                          |
| **无头 AI 评测**   | 6 大工作流类别 35 道确定性基准题 + 105 道扰动变体题                  | `npm run eval:mock` · `npm run eval:perturb`                                        |
| **端到端与回执**   | 70 项功能追踪矩阵、改动回执事实复验与 Chromium 真机全量 E2E          | `npm run test:matrix` · `npm run test:receipts` · `npm run test:e2e`                |

更多调试方式、变异探针与在线模型测试说明见 [测试与评测指南](docs/QA-AND-EVAL-FRAMEWORK.md)。

---

## 文档与参与贡献

| 文档                                            | 内容说明                                                    |
| ----------------------------------------------- | ----------------------------------------------------------- |
| [运行与配置指南](docs/SETUP.md)                 | 启动方式、环境变量大全、API 路由清单、数据备份与故障排查    |
| [架构与上下文](docs/AGENT-ARCHITECTURE.md)      | 选区感知、预算裁剪、历史压缩、事务写入与撤回恢复机制        |
| [工具协议与安全边界](docs/TOOLS-AND-SAFETY.md)  | 协议结构、16 个工具说明、批量删除拦截与扩展新工具指南       |
| [演示与提示词](docs/DEMO.md)                    | 90 秒宣传片分镜、真实能力与剪辑边界说明、可直接复现的提示词 |
| [测试与评测指南](docs/QA-AND-EVAL-FRAMEWORK.md) | 本地复跑命令、无头评测、变异探针与真机在线模型验证          |
| [文档导览与源码地图](docs/README.md)            | 按使用目的检索资料，直达各核心模块源码入口                  |

### 参与贡献

欢迎提交 Issue 与 Pull Request！本仓库采用 **OpenSpec 规格驱动协作流程**，提交改动前请先阅读 [开发协作指引](AGENTS.md)，并确保本地校验与 [OpenSpec 规格](openspec/specs/) 校验全部通过。

### 媒体致谢

产品演示视频配乐《连笔》使用 [VSCO 2 CE](https://versilian-studios.com/vsco-community/)（CC0）及 Alexander Holm 的 [Salamander Grand Piano, FreePats FLAC](https://freepats.zenvoid.org/Piano/acoustic-grand-piano.html)（[CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)）。
