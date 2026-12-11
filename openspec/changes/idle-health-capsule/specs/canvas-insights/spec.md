## MODIFIED Requirements

### Requirement: 画布结构健康体检与一键交由 AI 修复

画布系统必须（MUST）通过工作台封装函数 `analyzeCanvasHealth` 直接复用单源规则引擎 `inspectCanvasDocument`，统一识别孤立无连线图形节点（`isolated-node`）、高面积重叠遮挡节点（`overlapping-nodes`）、连线双向环路与主轴逆序（`hierarchy-disorder`）、同类型重复文案节点（`duplicate-text`）以及空白未命名图形（`empty-shape`）；当有效问题数大于 0 且用户停止操作满 `2500ms`（且当前未在运行 Agent、未处于批量删除确认、未拖拽平移或行内编辑、未处于空画布破冰卡且未按当前签名暂不提示）时，系统必须（MUST）在画布右下角静默呈现体检胶囊 `health-capsule`，展示「检出 N 处问题」与各类别计数，支持悬停时瞬态高亮全部问题元素，及点击「交给 AI 修复」通过统一画布指令栏携带 `audit-and-fix` 技能与仅问题元素引用发起自动修复。

#### Scenario: 检测孤立与重叠节点并定位高亮

- **WHEN** 画布中存在相互重叠超过阈值的图形或存在孤立节点，且用户停手满 `2500ms` 后悬停右下角 `health-capsule`
- **THEN** 胶囊展示总问题数与对应分类计数，并在画布中为全部问题元素点亮瞬态定位高亮圈

#### Scenario: 检测五类结构问题并完成定位高亮与 AI 修复联动

- **WHEN** 画布同时包含孤立节点、重叠节点、双向环路连线、重复文本节点与空白图形且用户停手满 `2500ms`
- **THEN** 右下角 `health-capsule` 完整统计「检出 N 处问题」与五类计数（孤立 · 重叠 · 重复 · 层级 · 空白），悬停时高亮全部问题元素，点击「交给 AI 修复」以 `audit-and-fix` 技能且仅引用问题元素通过统一指令栏发起自动修复并弹出改动回执

### Requirement: 手工新建元素的创作宽限

工作台必须（MUST）为用户手工新建的节点元素（工具条创建文本与图形、画布落点创建、剪贴板粘贴与克隆）维护一份只存在于内存中的「尚未定稿」台账，并把名单经 `analyzeCanvasHealth` 的 `draftElementIds` 传给规则引擎，使这些元素在定稿前不参与体检判定、不产生扣分。定稿规则必须（MUST）如下：新建之后第一次出现与它无关的画布改动即视为「失焦」；失焦之后再次出现一次与它无关的「新建以外」的改动（移动、改文字、删除、AI 改动画布等）即「定稿」。在它自身上的移动、缩放与样式调整不得（MUST NOT）使其失焦或定稿；连续新建其它元素不得（MUST NOT）使其定稿；一旦给它填入文字必须（MUST）立即定稿；元素被删除、切换或重置画布时必须（MUST）结束跟踪；撤销新建后重做必须（MUST）视为重新新建。台账不得（MUST NOT）写入文档或持久化，刷新页面后所有元素按原规则判定。

#### Scenario: 连续新建期间不扣分

- **WHEN** 用户在一张体检满分的流程图上从工具条连续新建一个矩形和一个文本框，期间没有做其它修改
- **THEN** 每落一笔后有效问题数仍为 0，即使停手满 `2500ms` 也不渲染 `health-capsule`

#### Scenario: 连续落笔记为同一段创作

- **WHEN** 用户在空白画布上连续新建 4 个空白矩形
- **THEN** 4 次新建后有效问题数仍为 0，停手后不出现 `health-capsule`

#### Scenario: 失焦并经过一次其它操作后按原规则判定

- **WHEN** 新建矩形与文本框之后，用户拖动文本框（一次与矩形无关的修改）并停手满 `2500ms`
- **THEN** 空白矩形定稿，被「孤立图形」与「尚未填写标题说明」两条规则检出，右下角 `health-capsule` 显示「检出 2 处问题」

#### Scenario: 给图形输入文字后定稿

- **WHEN** 用户双击新建的空白矩形并输入文字后停手满 `2500ms`
- **THEN** 该矩形不再计入「空白」，但因尚未连线仍被孤立规则检出，右下角 `health-capsule` 显示「检出 1 处问题」

#### Scenario: 刷新后遗留的空白图形按原规则判定

- **WHEN** 用户新建一个空白矩形后刷新页面并停手满 `2500ms`
- **THEN** 台账清空，该矩形被检出并触发右下角 `health-capsule`

### Requirement: 零问题时满分且不显示角标

当体检结果为 0 项有效问题时，工作台体检必须（MUST）返回 100 分，右下角不得（MUST NOT）渲染 `health-capsule` 的任何 DOM；通过「交给 AI 修复」或手工修复回到 0 问题后，胶囊必须（MUST）立即隐身。

#### Scenario: 没有有效问题

- **WHEN** 画布上没有需要处理的结构问题（包括问题元素都处于创作宽限中或空画布情形）
- **THEN** DOM 中不存在 `data-testid="health-capsule"` 节点

#### Scenario: 修复后回到零问题

- **WHEN** 用户对孤立图形点击 `health-capsule` 的「交给 AI 修复」且修复成功
- **THEN** `health-capsule` 立即从 DOM 中移除

## ADDED Requirements

### Requirement: 体检胶囊抑制条件与按问题签名暂不提示

用户持续拖拽/输入期间、`Agent` 运行中、批量删除确认挂起时、或空画布破冰卡展示时，右下角不得（MUST NOT）渲染 `health-capsule`。点击胶囊关闭按钮 `×` 时，系统必须（MUST）记录排序后的问题元素 ID 集合作为当前会话签名，在同一签名下不再弹出；当画布出现新的问题元素集合变化导致签名改变且用户再次停手 `2500ms` 后，胶囊必须（MUST）重新出现。全应用必须（MUST）移除顶栏体检按钮（`health-check-btn`）、角标、体检弹层（`health-popover`）、窄窗口「更多画布操作」体检项与命令面板 `cmd-health` 入口。

#### Scenario: 抑制状态下不打断用户

- **WHEN** 用户正在拖拽元素或输入文字，或处于 Agent 运行中、批量删除确认中、空画布破冰卡展示中
- **THEN** 右下角不渲染 `health-capsule`

#### Scenario: 关闭同签名静默且新增问题后复现

- **WHEN** 用户点击 `health-capsule` 的关闭按钮 `×` 后继续在空白处新建一个孤立节点并停手 `2500ms`
- **THEN** 关闭后同签名不再弹出，新增孤立节点改变问题签名后胶囊重新浮现

#### Scenario: 顶栏与命令面板不再存在旧体检入口

- **WHEN** 用户在工作台宽屏、窄屏或打开全局命令面板
- **THEN** 界面中均不再渲染 `health-check-btn`、`health-popover`、`canvas-more-health-item` 与 `cmd-health`

## REMOVED Requirements

### Requirement: 体检面板展示可定位描述并突出定位高亮
**Reason**: 顶栏体检弹层（`health-popover`）及每条建议的「定位高亮」按钮已被右下角静默体检胶囊（`health-capsule`）悬停统一高亮问题元素与「交给 AI 修复」机制取代。
