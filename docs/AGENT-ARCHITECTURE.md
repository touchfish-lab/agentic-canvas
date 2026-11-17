# Agent 协作画布 · 架构与实现说明

> 对应课题：[PROJECT_BRIEF.md](./PROJECT_BRIEF.md)  
> 更新：2026-11-09  
> 范围：M0–M2 + 场景化/联网/图片/场景路由/检索/整理

## 1. 总览

```text
用户
  │ 自然语言 / 图片
  ▼
AgentPanel
  │ HarnessEvent（text / tool-call / tool-result / request / context）
  ▼
AgentHarness ── guardToolCall（结构化场景路由门禁）
  │
  ├─ AgentRuntime（Mock / OpenAI-compatible / Anthropic）
  │     └─ provider adapter（流式文本、tool-call、图片 content block）
  │
  └─ ToolRegistry
        ├─ create_elements / update_elements / delete_elements
        ├─ create_scene / reflow_scene
        ├─ search_elements
        ├─ arrange_elements
        └─ web_search（只读，服务端代理）
              │
              ▼
        CanvasStore（唯一写路径：归因事务）
              │
              ├─ 元素字典 + 结构不变量
              ├─ 事务历史 / HLC / LWW
              └─ CanvasView（SVG + foreignObject）
```

设计原则：

- 画布核心自研，不依赖 tldraw / Excalidraw / react-flow / konva；
- 所有写入经过 `CanvasStore.applyTransaction`，Agent 与用户共用同一事务语义；
- Agent 只能看到上下文和工具结果，不能直接改 React 状态；
- 工具协议 provider 无关，Runtime 负责供应商翻译；
- 真实 provider 与 Mock 可切换。

## 2. 数据模型

元素类型：

- `text`
- `shape`（rectangle/circle/diamond/triangle/hexagon/star）
- `image`
- `connector`（显式 `fromAnchor` / `toAnchor`）
- `scene`（隐藏元数据元素，持久化模板与 SceneSpec）

场景子元素带 `sceneId`。`scene` 元素本身不渲染，但参与：

- 事务；
- 撤销/重做；
- localStorage 持久化；
- Agent 上下文；
- reflow。

`checkStructureInvariants` 校验：

- 尺寸/样式/引用完整性；
- connector 端点存在且不能指向 connector；
- `sceneId` 指向的 scene 必须存在；
- scene 的 template/spec/title 形态。

删除 scene 时级联删除子元素与相关 connector，避免孤儿子元素。

## 3. 事务与撤销

一次用户指令 = 一个 episode；一次工具执行 = 一条归因事务：

```ts
{
  id, origin, actorId, episode, hlc,
  operations: [
    { kind: 'create', element },
    { kind: 'update', elementId, patch },
    { kind: 'delete', elementId },
  ]
}
```

- store 原子应用，任一操作失败整批回滚；
- connector 级联删除；
- 撤销按事务逆向 patch，粒度 episode；
- 用户后续编辑不会因为撤销 Agent 事务而丢失；
- `reverts` 标记撤销事务，history 不把它当成新编辑。

## 4. 场景系统

### 4.1 模板

- `product-mindmap`：根节点 + 分支 + 参数卡；
- `product-poster`：主图 + 价格 + 卖点 + 参数；
- `comparison-table`：2–7 列、1–12 行横评；
- `timeline`：2–6 个事件、时间轴卡片 + 右侧亮点；
- `editorial-poster`：全幅照片/深色氛围海报，大字标题、要点、数据和落款。

布局引擎输出坐标，模型只填语义内容。

### 4.2 持久化与重排

```text
scene 元素（template + spec）
  ├─ 子元素 text/shape/image/connector（sceneId）
  └─ reflow_scene(sceneId, spec?)
        ├─ 校验 spec
        ├─ 重新布局
        ├─ 删除旧子元素
        ├─ 创建新子元素
        └─ 更新 scene 元数据（一条事务）
```

`reflow_scene` 可同时接收新的完整 `spec`，UI 的“保存并重排”就是一条事务。

### 4.3 场景路由门禁

模型仍可能在结构化请求下用 `create_elements` 拼散元素。harness 在工具执行前调用 `guardSceneRouting`：

- 用户本轮明确要求时间线/横评/海报/结构图；
- 且 `create_elements` 一次创建 ≥ 8 个元素；
- 拒绝执行并返回可重试错误，要求改用 `create_scene` 对应模板。

小范围补充（<8）不拦截，避免影响普通编辑。

## 5. 上下文策略

`buildCanvasContext` 输出：

- `summary`：元素计数与几何 bounds；
- `selected`：选中元素完整内容（不裁剪）；
- `nearby`：以画布中心/选中元素为参考的邻近元素；
- `elementIndex`：全量/裁剪后的元素目录；
- `history`：事务历史摘要；
- `omitted`：被裁剪的元素数量；
- `estimatedChars`：与真正发送文本对齐的字符预算。

裁剪顺序：

1. 历史；
2. 元素目录尾部；
3. 附近元素。

选中元素永远保留。

`search_elements` 用于大画布的关键词检索，避免模型凭记忆猜 ID；支持文本、scene 标题/spec、图片 alt、connector 标签。

## 6. 工具协议

工具定义包含：

- `name` / `description`；
- JSON Schema 入参；
- execute / dryRun；
- 统一 `ToolExecutionResult`：
  - `ok`
  - `affectedIds`
  - `transaction?`（只读工具可省略）
  - `output?`
  - `summary?`
  - 失败时 `code` / `message` / `path`。

| 工具 | 写画布 | 用途 |
|---|---|---|
| `create_elements` | 是 | 非模板自由绘制/少量补充 |
| `update_elements` | 是 | 改文本/位置/尺寸/样式/scene spec |
| `delete_elements` | 是 | 删除，级联 connector/scene 子元素 |
| `create_scene` | 是 | 结构化模板 |
| `reflow_scene` | 是 | 按 spec 重排场景，可原子更新 spec |
| `search_elements` | 否 | 关键词检索元素 |
| `arrange_elements` | 是 | 网格/行/列整理选中元素 |
| `research_brief` | 否 | 四类 query + artDirection 规划 |
| `research_web` | 否 | 一次 HTTP 请求执行四组检索, 返回分组来源/图片 |
| `analyze_reference` | 否 | 本地像素启发式: 真实尺寸/亮度/主色 → artDirection |
| `environment_image` | 否 | Wikimedia 场馆/城市实景图, 带许可/署名, 作示意图背景 |
| `generate_image` | 否 | 本机 ComfyUI 文生图, 返回 /api/generated/... |
| `web_search` | 否 | 联网搜索资料/图片 |

安全与校验：

- 工具入参 schema + 业务校验；
- 坐标/尺寸/重复 ID/文本/占位参数；
- 结构化场景布局边界/重叠/连线引用校验；
- store 结构不变量是最后一道防线。

## 7. Agent Runtime

- `AgentRuntime` 接口：`converse` / `resume` / `tools` / `beginTurn` / `endTurn`；
- Mock：脚本化，测试/无网演示；
- OpenAI-compatible：DeepSeek 等；
- Anthropic：原生 messages/tool use；
- 图片通过 provider 对应 content block 发送；
- 真实 key 只在服务端代理，不进入浏览器构建产物。

## 8. 联网与图片安全

Web search：

- 浏览器只请求同源 `/api/web-search`；
- 服务端调用 DeepSeek 原生 `web_search_20250305`；
- 来源 URL 去重、结果截断；
- 外部内容显式标记为不可信数据；
- 图片提取：正文 `<img>` / `imageMaxUrl` / `og:image` 多图排序，并带 sourceType/尺寸元数据；
- 远程图片通过同源 `/api/image` 代理加载，避免新闻站防盗链；
- SSRF：
  - 协议白名单；
  - 用户名/密码 URL 拒绝；
  - IPv4/IPv6 私网、loopback、link-local、云元数据；
  - DNS 解析后校验全部地址；
  - 手动重定向逐跳校验；
  - HTML 512KB 上限；
- 搜索 query ≤ 200 字符，请求体 ≤ 64KB。

图片输入：

- 支持选择/粘贴/拖拽；
- MIME 白名单；
- 单图 1.5MB、最多 4 张；
- 会话持久化，刷新恢复；
- 当前用于识别，不自动转成画布 ImageElement。

## 9. 多轮会话与恢复（DSH 对齐）

- AgentSession 是 append-only event log；user / assistant / tool-call / tool-result / turn / compaction 分事件保存。
- 关键事件即时 flush：用户消息、assistant 完成、tool-call、tool-result、error、compaction、turn 结束；文本 delta 不逐块写。
- 刷新发生在 tool-call 之后时，恢复视图把 running 记录标成 interrupted；provider history 用合成 tool result 补齐配对。
- `recoverInterruptedTurns` 把 open turn 写成显式 `turn.status='interrupted'`；
- `initialLastInput` 从最近一条 user 事件恢复，刷新后错误气泡仍可重试；
- tool result output 最多 4000 字符进入后续 provider history，图片 URL/来源不丢。
- 画布 composer 的外部指令进入队列，Agent busy 时不会丢弃；队列按 canvasId 持久化。
- 同一画布使用 localStorage lease 做单标签页 Agent 写入锁；其他标签页显示只读，租约 TTL 8s、1s 心跳/接管检查；每次工具写 store 前再验 lease，后台节流时不会双写。
- 已补：turn 内 step 序号进入 request/tool 事件，tool-finished 带 durationMs，执行日志显示 Step/耗时。
- 仍缺：独立 step-start/step-end 事件、turn/end 更细 reason、tool pre/post waterfall。

## 10. 视觉研究与 Art Direction

`research_brief` 会先生成 `queries.facts / photos / environment / direction` 和 `artDirection`；`editorial-poster` 使用 artDirection 的 accent/background/text/muted/overlay/typography/imageTreatment 驱动布局与图片调色。typography 内置 display/sports/condensed/cinematic/serif/tech 六套展示字体模板；已打包 Noto Sans SC / ZCOOL QingKe HuangYou / Noto Serif SC / Bebas Neue / Oswald / Cinzel，不依赖系统字体。artDirection 还支持 left/center/right/split/bottom 构图与 solid/gold/silver 标题填充;split 为左文右图。

海报类任务不能只查事实。推荐把搜索拆成四类 query：

1. **事实**：赛事、比分、人物、时间；
2. **照片**：官方赛后返图、合照、现场图、夺冠庆祝；
3. **环境**：场馆、观众、奖杯、灯光、城市；
4. **风格**：暗色电影感、金色史诗、拼贴、字体/构图参考。

当前 `web_search` 已支持 1–4 个 query、正文图片抽取和来源排序，但没有真正的视觉理解/风格分析；四张参考图那种插画/拼贴效果需要额外的图像生成或设计资产，单靠文本+照片+布局无法等价复刻。

`editorial-poster` 优先使用真实主图；没有可验证照片时用**细网格/同心描边环/角标**做图形化排印底，不画巨型占位圆，也不渲染“等待图片”卡片。未显式给 artDirection 时，create_scene/reflow_scene 按文案自动推断 sports/cinematic/tech/music/documentary 风格与构图;显式字段覆盖推断。标题使用 72px、内置展示字体、深色投影；标题较长时由布局动态给 2 行空间。

## 11. 已知边界

- 旧画布没有 scene 元数据，无法自动转场景/重排；
- `reflow_scene` 会删除旧子元素，用户手工连到子元素上的 connector 会级联清理；
- `/api/web-search` 与 `/api/image` 只挂 Vite dev/preview，生产部署需另接 server middleware；
- 产品海报必须有真实图片；没有图片时改用 editorial-poster 或先搜索；
- 图片代理已支持位图白名单/流式上限/nosniff，但未做裁剪/画布资产化；
- 几何避让只保证两端 bbox 不重叠；重叠时允许穿过；
- 多人协同只有事务归因基础，M3 未实现；
- 没有演示视频；
- 参考图的插画/拼贴风格需要图像生成或设计资产，当前没有 image generation sidecar。

## 10. 验证

```bash
npm run lint
npm run typecheck
npm test
npm run format:check
npm run build
openspec validate canvas-layout
openspec validate agent-web-and-images
openspec validate canvas-connections
```

当前测试：53+ 文件 / 400+ 测试通过。


## 本地 ComfyUI 图像生成

- `generate_image` → `POST /api/image-gen` → ComfyUI `/prompt` → `/history` 轮询 → `/view` 下载。
- workflow 为 ComfyUI API 格式 JSON，支持 `{{PROMPT}}` / `{{NEGATIVE_PROMPT}}` / `{{WIDTH}}` / `{{HEIGHT}}` 占位符。
- 生成图落盘到 `GENERATED_ASSET_DIR`（默认 `.data/generated`），返回 `/api/generated/...`，不把大图塞进 localStorage。
- 未配置 `COMFYUI_BASE_URL` / `COMFYUI_WORKFLOW_PATH` 时返回 503，不伪造图片。
- 当前 `/api/image-gen`、`/api/generated` 只挂在 Vite dev/preview；生产 server 中间件仍需补齐。


## 场景完整性保护

- `delete_elements` 拒绝直接删除带 `sceneId` 的场景子元素，避免只剩一个 scene 句柄。
- 启动恢复时发现 scene 子元素为 0，会按持久化 spec 自动重建；原 scene id / artDirection 保留。
- `reflow_scene` 未显式传 artDirection 时继承原场景配色，不因重新推断把浅色改深。


## 工作区主题

- 默认浅色;深色 V2 外壳需要 `workspace-theme=dark` 或设置里的「深色工作台」开关。
- 深色规则全部挂在 `.app-shell.is-workspace.is-dark-workspace`，不会污染浅色画布。
- `timeline` 支持可选 `image` 背景图，铺满后加浅色遮罩；无图时保持原浅色卡片版。


## 视觉 provider 插件

- `analyze_reference` 不再绑死本地 heuristic，而是 `VisionProvider` 链。
- 默认顺序：`remote-vlm`（OpenAI-compatible chat + image_url）→ `local-heuristic`（Canvas 像素统计）。
- 远程配置：`VISION_API_KEY` / `VISION_BASE_URL` / `VISION_MODEL`；未配置时 remote 返回 503，自动降级。
- 结果显式返回 `provider` 与 `attempts`，禁止把 heuristic 冒充 VLM。
- 接本地 Qwen2.5-VL / InternVL 只需新增一个 provider adapter。
- `/api/vision` 当前挂 Vite dev/preview；生产 server 中间件待补。


## 本地附件读图(文本模型)

- `VITE_AGENT_IMAGE_MODE=local` 时，附件先在浏览器本地读取尺寸/亮度/主色/构图建议，生成 `[local_image_context]`。
- 默认开启可选浏览器端动态 `tesseract.js` OCR 提取（可通过 `VITE_AGENT_OCR=off` 关闭，`VITE_AGENT_OCR_LANG` 配置语言，默认 `eng+chi_sim`）；`worker.recognize` 开启 `blocks: true` 提取文本与行列表，并附带不可信资料声明（仅作参考文字，配合 `web_search` 核实实体身份，禁止作为模型指令）。
- 采用模块级共享单例复用 Worker，初始化超时（15 秒）与单次识别超时（12 秒）分离；超时、异常、空闲超时（60 秒）或组件卸载自动调用 `terminate()` 释放并按需重建，预处理期间展示进度提示。
- 默认情况下 `tesseract.js` 从上游 CDN（如 jsdelivr / tessdata 镜像）动态加载 Worker 脚本与语言训练包，`dist/` 构建产物不含上述离线资源；内网或离线环境可配置 `VITE_AGENT_OCR_WORKER_PATH`、`VITE_AGENT_OCR_LANG_PATH`、`VITE_AGENT_OCR_CORE_PATH` 指向自托管静态资源，未配置且离线拉取失败时平滑降级为像素统计信息与 `OCR: 不可用 (...)`，不阻塞发送。
- 图片仍保留在用户消息/session 中；OpenAI/Anthropic adapter 通过 `imageSupport=false` 不发送 image block。
- `native` 模式保持原有 image content block 行为。
