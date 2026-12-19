# canvas-rule-engine Specification

## Purpose

定义离线纯规则画布结构健康检测引擎与只读体检工具 `inspect_canvas` 的行为规范，支持检测孤立节点、重叠遮挡、连线流向异常、重复文案与空白图形，并隔离受控场景内部模板子元素避免误报。

## Requirements

### Requirement: 离线纯规则画布结构体检

规则引擎 `inspectCanvasDocument` 必须（MUST）仅依赖 `CanvasDocument` 与几何纯函数即可在本地离线运行，能够检测孤立节点（`isolated-node`）、重复内容（`duplicate-content`）、层级与流向混乱（`hierarchy-disorder`）、重叠遮挡（`overlapping-elements`）与空白图形（`unnamed-shape`），全部五项规则必须（MUST）严格隔离 `sceneId` 不为空的受控模板子元素与场景内部连线，确保 `comparison-table` 多列同值单元格、`editorial-poster` 背景图叠加与模板卡片零误报；检出 `hierarchy-disorder` 时返回 `elementIds` 包含涉及的自由节点 ID 与异常连线 ID。

#### Scenario: 检出孤立节点、重叠、重复内容、流向混乱与空白图形
- **WHEN** 画布中同时存在未连线图形、交集超 30% 的自由节点、重复文本节点、逆向或双向环路连线以及空白图形
- **THEN** `inspectCanvasDocument` 返回包含全部五类 `kind` 的诊断条目，每条携带准确 `elementIds` 与推荐工具名，且评分低于 100

#### Scenario: 对受控场景内部元素零误报
- **WHEN** 画布仅包含通过 `create_scene` 生成的 `editorial-poster`（含全幅背景图与前景文本叠加）或包含相同状态文案单元格的 `comparison-table`
- **THEN** `inspectCanvasDocument` 返回 100 分且不产出 `overlapping-elements`、`isolated-node`、`duplicate-content` 或 `hierarchy-disorder` 误报警示

### Requirement: 只读诊断工具 inspect_canvas

系统必须（MUST）通过 `ToolRegistry` 暴露只读工具 `inspect_canvas`，支持可选 `categories` 过滤并返回结构化体检结果与中文摘要；执行与 `dryRun` 均不得（MUST NOT）产生画布写入事务。

#### Scenario: 经注册表调用 inspect_canvas
- **WHEN** 通过 `registry.execute` 调用 `inspect_canvas`
- **THEN** 返回 `ok: true`、结构化 `output` 与摘要文本，且 `store` 事务记录不增加

### Requirement: 尚未定稿元素的体检宽限

规则引擎 `inspectCanvasDocument` 必须（MUST）支持通过 `InspectCanvasOptions.draftElementIds` 声明「尚未定稿」的元素（用户刚手工新建、还没来得及输入文字的元素）；名单内的元素以及两端连着它的自由连线不得（MUST NOT）参与任何规则的检出，也不得计入评分扣分，而报告的 `counts` 仍必须（MUST）如实统计画布上的全部可见元素与连线。未提供该选项（例如 `inspect_canvas` 工具与离线评测评分）时，规则引擎必须（MUST）保持原有判定结果与评分不变；规则种类与 `CanvasInspectionReport` 的结构不得（MUST NOT）改变。

#### Scenario: 刚新建的空白图形不计入空白与孤立规则

- **WHEN** 一张结构连通的流程图上新增一个尚未填写文字的矩形，调用方把它（以及同期新建的占位文本框）通过 `draftElementIds` 声明为尚未定稿
- **THEN** 报告不产出 `unnamed-shape`、`isolated-node` 等任何诊断条目，评分为 100，且 `counts.totalVisibleNodes` 与 `counts.connectors` 仍统计到画布上的全部元素与连线

#### Scenario: 不声明宽限时保持原有判定

- **WHEN** 对同一张画布调用 `inspectCanvasDocument` 时不传 `draftElementIds`
- **THEN** 报告同时产出 `unnamed-shape` 与 `isolated-node` 两条诊断，二者的 `elementIds` 都只包含该矩形，评分为 74

#### Scenario: 定稿后仍为空白则按原规则判定

- **WHEN** 该矩形不再出现在 `draftElementIds` 中，但文字仍为空
- **THEN** 报告同时产出 `unnamed-shape` 与 `isolated-node`，`elementIds` 指向该矩形，评分为 74

#### Scenario: 填写文字后只剩原规则中仍然成立的问题

- **WHEN** 该矩形已经填写了文字但尚未连线
- **THEN** 报告不再产出 `unnamed-shape`，但仍产出 `isolated-node`，评分为 82

#### Scenario: 宽限不会连带改变其它节点的判定

- **WHEN** 画布上两个已连线的节点本身没有问题，另有新建的空白矩形处于宽限中
- **THEN** 报告不产出任何诊断，评分为 100

### Requirement: 体检建议使用可定位的元素名称

规则引擎产出的诊断 `title`、`detail` 与修复提示词 `suggestion` 必须（MUST）用 `elementDisplayName` 的可定位名称指代问题元素：有名称的元素用「类型「名称」」，无名称的元素用「方位的类型」，同一方位的多个无名元素用序号区分；全部文案不得（MUST NOT）出现 `el-id-` 形式的元素 ID。修复提示词必须（MUST）保留 `connect_elements`、`update_elements`、`arrange_elements` 的工具引导语，以保证「交由 AI 修复」仍能被规划器识别为体检修复请求。点名数量必须（MUST）受限，超出部分折叠为「等 N 个元素」。

#### Scenario: 空白图形以方位与类型指代

- **WHEN** 画布左上角与右下角各有一个未连线、未填写文字的矩形，运行体检
- **THEN** 孤立图形建议的 `detail` 为「左上角的矩形、右下角的矩形 尚未与其余节点建立连线，流程结构可能存在断点。」，空白图形建议的 `detail` 为「左上角的矩形、右下角的矩形 为空白图形，尚未填写文字，对话上下文与语义检索均无法识别其含义。」，且全部 `title`、`detail`、`suggestion` 均不含 `el-id-`

#### Scenario: 有名称的元素以类型与名称指代

- **WHEN** 未连线的矩形已经填写了名称
- **THEN** 孤立图形建议的 `detail` 以「矩形「名称」」开头，且不含 `el-id-`

#### Scenario: 同方位的无名元素以序号区分

- **WHEN** 两个未填写文字的矩形相互重叠且落在同一方位
- **THEN** 重叠遮挡建议的 `detail` 形如「中间的矩形（第 1 个） 与 中间的矩形（第 2 个） 交集面积占比超过 30%」，不会出现「某图形 与 某图形」的歧义

#### Scenario: 涉及元素较多时折叠数量

- **WHEN** 某条诊断涉及的元素超过 3 个
- **THEN** 文案只点名前 3 个元素，并以「等 N 个元素」给出实际涉及的元素总数

#### Scenario: 修复提示词仍被识别为体检修复请求

- **WHEN** 用户在体检卡片上点击「交由 AI 修复」，右侧协作面板把孤立图形的修复提示词发给 Mock 规划器
- **THEN** 规划器为该图形补充连线并复检，体检回到 100 分，发给右侧的提示词不含 `el-id-`

### Requirement: 体检类离线评测保持通过

规则引擎文案与宽限能力的调整不得（MUST NOT）改变离线评测的判定结果：`npm run eval:mock` 运行后，体检诊断与修复类题目必须（MUST）全部通过，且终态健康分与调整前一致。

#### Scenario: 运行 Mock 评测集

- **WHEN** 执行 `npm run eval:mock`
- **THEN** 36 道题目全部通过，其中 `w3-01` 至 `w3-06` 体检诊断与修复类题目的终态健康分均为 100

### Requirement: 业务回边、表格识别与穿卡检测

`inspectCanvasDocument` MUST 根据业务语义和有向路径识别合法回边，并区分容器背景与同层遮挡。自由节点排成至少两列时，紧凑网格须有表头或相邻行列延续的证据，较宽松的表格须有至少三行、等行距、对齐的列中心和同列事项依赖。符合条件的表头和单元格免于孤立告警。普通自由节点仍须检查孤立，实际穿卡与同层遮挡仍须告警。

#### Scenario: 合法申诉或重试回边不触发层级告警
- **WHEN** 主流程包含有明确返工、申诉或重试语义且回到既有节点的业务边
- **THEN** 体检不报告该边为 hierarchy-disorder

#### Scenario: 普通逆序边仍然告警
- **WHEN** 主轴方向明确，某条普通边逆向且不具有业务回边语义
- **THEN** 体检仍报告 hierarchy-disorder 并定位相关节点与连线

#### Scenario: 自由表格网格不触发孤立节点告警
- **WHEN** 两行两列的紧凑自由图形具有可识别的列名或统一的表头样式，所有单元格都未连线
- **THEN** 表头和单元格不被判定为孤立节点

#### Scenario: 实际穿卡仍告警
- **WHEN** 连线几何路径穿过流程节点，或两个非包含的自由节点明显重叠
- **THEN** 体检以 overlapping-elements 返回异常节点或穿卡连线与受遮挡节点 ID，按实际路由判断，不以端点直线代替

#### Scenario: 穿卡可解释并可修复
- **WHEN** 多条连线穿过非端点卡片
- **THEN** 逐一列出连线、端点和卡片，定位包含连线，整理只传入相关节点

#### Scenario: 文案不能单独决定布局角色
- **WHEN** 普通卡片带有参考资料前缀，或判断分支只有否定文案而无正向出口
- **THEN** 不单凭文字绕过孤立和逆向检查

### Requirement: 体检与实际布局及修复范围一致

体检 SHALL 依据可见方向判断层级，区分表格与普通卡片。工作台的单项重叠修复必须保留原有关系。

#### Scenario: 起点箭头和双向连线

- **WHEN** 只有起点箭头或两端箭头状态相同
- **THEN** 前者按可见方向判断依赖，后者不参与单向层级判断。所有连线仍参与穿卡诊断

#### Scenario: 四张独立业务卡

- **WHEN** 四张卡片仅在几何上形成紧凑的两行两列，没有表头或相邻连续行列证据
- **THEN** 保留孤立告警，具备表头证据的同布局表格不误报

#### Scenario: 穿卡与孤立同时出现

- **WHEN** 用户只选择重叠项的 AI 修复
- **THEN** 定位可包含连线，排版只引用相关节点，保留原有关系与无关卡片。超过工具限制时提示分段整理

#### Scenario: 连线方向与旧文档

- **WHEN** 旧文档没有设置终点箭头，或用户显式设置反向、双向或无向连线
- **THEN** 缺省沿用工具栏的终点箭头，显式样式优先。渲染、选区审批和连线变更描述遵守可见方向，无向导图可按父子关系描述
