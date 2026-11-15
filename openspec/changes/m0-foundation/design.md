# M0 设计:接口冻结与项目奠基

## Context

绿地项目,三人小组按三条子系统线并行开发:成员 A 画布引擎与协同通道、成员 B Agent Runtime 与检索、成员 C 工具协议与安全机制。B 读取 A 的画布快照与选中态,C 调用 A 的 store 写入 API,B 发起工具调用到 C。依赖关系单向无环,但 A 是全组唯一的串行关键路径,接口质量决定并行开发的成败。课题硬约束:画布核心逻辑自研(禁止 tldraw、Excalidraw、react-flow、konva),必须接真实大模型 API,必须抽象可替换的 Agent Runtime 与 Tool Calling 协议。

本 change 产出接口约定与工程基础,是 M1~M4 全部变更的输入。完整分工与里程碑见 `docs/TEAM_PLAN.md`。

## Goals / Non-Goals

**Goals:**

- 三份接口约定文件定稿并合入 main:画布数据模型与 store API(A 主笔)、工具协议 schema(C 主笔)、Agent Runtime 接口(B 主笔)。
- 11 项跨线接口决策(D8~D18)在 M0 收敛会定案:D8~D16 记录在本文件 Decisions 与 specs 中,D17/D18(服务器职责边界、降级开关)记录在本文件,其 spec requirement 在 M2 协同变更提出时补充。
- 仓库脚手架、代码规范、CI 门禁就位,第一个 PR 即由 CI 把关。
- store 的归因事务 API 以 headless 形态先行(接口与骨架),为 M1 的最小垂直切片开门。

**Non-Goals:**

- 不实现完整画布交互、真实模型接入、五个工具的完整实现(属于 M1/M2 变更)。
- 不实现协同服务器与广播逻辑(本 change 只预留 `src/server` 目录与事务格式定义)。
- 不引入 CRDT、状态管理中间件之外的额外架构组件。

## Decisions

### 架构决策

**D1 · 核心架构采用归因事务流。** 每一次画布写入,无论来源(本地用户、Agent 工具执行、远程用户),都是一条带归因的事务记录,store 只接受事务形式的写入。操作日志(C 产出)、协同广播(A 产出)、历史上下文(B 读取)消费同一份数据。理由:撤销、diff、归因、协同四个机制全部建立在自己的事务模型上,一份实现支撑四个挑战项。备选方案(各自维护日志与广播通道)会催生三套不一致的写路径。

**D2 · 按子系统三条线划分,接口先行。** 三份接口文件进 main 之前不写功能;进 main 之后 `shared/` 改动需三人同意(小 PR + 群里说明)。理由:三人并行最大的失败方式是各写各的最后接不上;接口冻结把集成风险从 M2 提前到 M0。

### 技术选型

**D3 · React + Vite + TypeScript + Zustand + 原生 SVG 渲染 + localStorage。** SVG 元素自带 DOM 事件目标,命中测试无需手写;课题规模(百级元素)无性能压力;Zustand 单一数据源加不可变更新,事务快照与逆向 patch 容易实现。备选:Canvas 2D 渲染需自建命中测试与事件系统,在禁用完整画布库的前提下成本不成比例;Redux 的样板成本对三人小团队无收益。

**D4 · 模型接入用 OpenAI 兼容接口与 Anthropic SDK,工具调用使用 provider 原生 function calling。** 提示词只承担任务描述,不要求模型输出裸 JSON(截断、幻觉 ID、格式漂移会在 M2 最紧张时段爆发);幻觉元素 ID 靠 C 的校验错误以 tool result 回传让模型自纠。工具调用回合用非流式(两家的工具调用参数都是分片增量到达,拼装成本高),纯文本回复再开流式。

**D5 · 仓库单包形态,server 独立 tsconfig。** 前端(Vite + React)与协同服务器(Node + ws)共用一个 `package.json`;server 使用独立 tsconfig(`tsconfig.server.json`)并以 node 环境运行 vitest,独立进程启动。理由:只有两个代码库且依赖集合不相交(ws 与前端依赖无冲突),workspaces 只增加脚手架与 CI 的维护成本。

**D6 · 持久化。** localStorage 分键存储(画布文档一个键、执行记录一个键,记录设条数上限),带 `schemaVersion` 与损坏数据兜底。IndexedDB 备选可用,按团队熟悉度在收敛会确认。

**D7 · 模型调用经 Node 服务端中转。** 真实供应商 Runtime 实现(OpenAI 兼容、Anthropic)必须运行在 server 进程;Mock 实现允许在前端进程内运行(供 M1 垂直切片与自动化测试使用)。前端面板统一经 shared Runtime 接口消费事件流;真实模式下该接口由本地 server 的模型代理端点承载,流式响应使用 SSE,工具调用回合为非流式请求/响应;端点路径与请求体在 M2 change 定案,SSE 事件类型与 shared Runtime 事件流一致。key 只存在于 server 端环境变量,不进入前端构建产物。职责划分:模型代理端点、请求/响应处理与 Runtime 装配归成员 B(模型访问链路单一负责人);server 进程负责宿主与启动,归成员 A 的协同通道线,与协同中继同进程(单 Node 进程同时承担中继与模型代理)。理由:浏览器直连时 Vite 将 `VITE_*` 环境变量内联进构建产物,key 对浏览器可见;Anthropic SDK 的浏览器使用默认禁用(需显式开启 `dangerouslyAllowBrowser` 并携带危险访问头),是供应商标记的风险模式;OpenAI 兼容各家对浏览器跨域的支持不一,差异收敛到服务端使模型接入决策(D4)更稳。备选(浏览器直连)排除:key 暴露且逐供应商适配。

### 接口决策(11 项,M0 收敛会定案对象,与 `docs/TEAM_PLAN.md` 第四节清单逐项对应)

**D8 · 画布数据模型与连线表示。** 三类元素(文本 text、图形 shape、连线 connector);connector 以被连接元素的 `id` 引用两端,端点位置随元素移动重算,级联删除按数据模型规则执行。理由:连线端点若存绝对坐标,C 的工具层与 A 的几何层需要各自维护坐标一致性,一次移动就可能产生悬挂引用;元素 ID 引用把端点变化收敛在 A 的几何层,B 的上下文构建与 C 的工具调用统一以元素 ID 引用。锚点模式的几何细节待收敛会确认(见 Open Questions)。

**D9 · store 事务写入语义。** 写入 API 只有 batch/事务形态,一次工具调用整体成功或整体失败、构成一个撤销单元;必填 `origin: 'user' | 'agent'`、`actorId`、`episode`。理由:按单元素提供写入 API 会让「失败后画布可用」与撤销都做不出来,且该缺陷会在 M2 才暴露,导致冻结接口被推翻。

**D10 · ID 生成与引用策略。** 真实 ID 由工具执行层(C)在执行时分配;schema 允许模型携带调用内临时引用(如 `tempId`)并定义映射规则。理由:由模型直接提供 ID 会造成撞车与悬挂引用;该决策同时约束 C 的 schema 与 B 的提示词。

**D11 · 工具协议 provider 无关。** C 维护中立 schema(工具名、描述、入参 JSON Schema、结果与错误结构),B 的各 Runtime 实现负责翻译为 OpenAI tools 或 Anthropic tool_use。理由:若直接按某一家格式写工具定义,切换供应商时注册表全部重写,「可替换 Runtime」被架空。

**D12 · 执行记录持久化归属。** A 提供分命名空间的存储服务,B/C 各自持有记录结构。理由:避免 A 的持久化代码反向依赖 B/C 的内部结构。

**D13 · 受影响元素反查。** C 的执行结果携带 `affectedIds`,A 的 store 提供 highlight/focus 瞬态状态。理由:对话面板「点击引用定位高亮」依赖两处接口,漏掉会在 M2 出现第一次跨线改接口。

**D14 · 事务流格式。** 一条事务 = 操作数组 + `origin` + `actorId` + `episode` + HLC 时间戳;操作日志、协同广播、历史上下文共用此格式。HLC 采用标准混合逻辑时钟(Kulkarni),表示为二元组(物理毫秒时间戳 `physical`,逻辑计数器 `counter`),序列化时各自为整数。生成规则:本地事件(发出事务)时,物理时钟分量 `l' = max(last.physical, P)`,若 `l' == last.physical` 则逻辑计数器 `c' = last.counter + 1`,否则 `c' = 0`,即 HLC = (l', c');接收事件(收到远端事务的 HLC(Pr, cr))时,物理时钟分量 `l' = max(last.physical, Pr, P)`,若 `l' == last.physical` 且 `l' == Pr` 则 `c' = max(last.counter, cr) + 1`,若 `l' == last.physical` 则 `c' = last.counter + 1`,若 `l' == Pr` 则 `c' = cr + 1`,否则 `c' = 0`。该算法保证严格单调递增,避免物理时钟回拨或滞后导致 HLC 倒退。一个事务只分配一个 HLC,在事务发出时生成,原子应用期间不再更新。HLC 由写入端客户端生成,独立于协同组件,单机与协同模式统一适用;中继服务器不编号,保持 D17 的纯中继。排序规则:同元素并发写入按 `(HLC, actorId)` 字典序全序比较(HLC 相等时比较 `actorId`),最后写入为准。episode:「用户指令」指用户在对话面板发出的一条消息;B 在指令发起时生成新的 episode ID(全局唯一字符串,UUID v4),该指令触发的全部工具执行共享同一 episode,工具执行层只引用不生成;下一条用户消息生成新 episode。

**D15 · 冲突策略。** 元素级 last-write-wins + 事务原子应用。数据同步层不引入 CRDT(如 Yjs):它符合课题禁库条款,但撤销、diff、归因都要围绕其文档模型整体重写;课题演示规模 2~3 人,LWW 够用。

**D16 · 撤销语义。** 按事务内被改元素逆向 patch 回退(删除 Agent 新建的、恢复 Agent 删除的、被修改的恢复到事务前);粒度为一条用户指令下的整段执行(episode);撤销本身是一条广播事务,全端一致回退;被撤销的执行在历史中标记。整文档快照回退会毁掉用户后续编辑,排除。

**D17 · 协同服务器职责边界。** 纯中继 + 房间管理 + 在线列表,无业务逻辑;工具执行与校验只发生在发起端,同步内容为校验后的事务,校验逻辑全局只有一份。备选:服务端校验会把 C 的校验逻辑复制到服务器,带来双份维护。

**D18 · 降级开关。** 协同通道故障时切单机运行;P0 验收链路完全独立于协同组件。

### 工程流程

**D19 · 测试与 CI。** PR 必带对应测试;GitHub Actions 执行 lint + vitest 作为合并门禁;store 优先交付 headless 可测版本(vitest 直接驱动),渲染与交互随后并行。

## Risks / Trade-offs

- [接口冻结后仍需修订] → `shared/` 三人共管 + 小 PR 流程;M2 里程碑末做接口与实现的中期一致性检查。
- [LWW 冲突策略在并发编辑下丢改] → 演示规模 2~3 人;事务原子应用保证粒度;课题要求的是「区分操作」与「解释谁改了什么」,不要求无缝合并。
- [A 线是串行关键路径] → headless store 最优先;M1 只做最小垂直切片;M2 末按看板复查三线进度并再平衡。
- [模型输出不稳定] → provider 原生 function calling + 校验错误回传自纠 + 对话链路的错误提示与重试。
- [协同复杂度超预期] → 降级开关预置,协同故障不影响 P0 验收。

## Migration Plan

绿地项目,无迁移需求。本 change 的实现全部为新增文件与配置,合入 main 即完成。

## Open Questions

- 模型供应商与调用档位:**已定案(2026-11-15,issue #67)**——按已合入代码走「一套 env 键 + 运行时切 provider」(`VITE_AGENT_PROVIDER` / `VITE_AGENT_MODEL` + 服务端 `OPENAI_API_KEY` / `ANTHROPIC_API_KEY`),不引入 `MODEL_DEBUG_*` / `MODEL_DEMO_*` 前缀;变量口径与理由见 `docs/M0-CONVERGENCE.md` 议题 1。key 管理人:成员 B。
- 存储:**已按代码回写(2026-11-15)**——localStorage 为 D6 主方案(`src/shared/persistence.ts:147-161`),IndexedDB 保留备选;待成员 A 在 issue #67 一句确认。
- connector 锚点:**已按代码回写(2026-11-15)**——`AnchorPosition` 含 `'auto'`,`'auto'` = 中心连线与元素边界求交、`'center'` = 元素中心(`src/shared/geometry.ts:165-191`);待成员 C 在 issue #67 一句确认。
