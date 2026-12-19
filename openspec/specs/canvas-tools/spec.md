# canvas-tools Specification

## Purpose

定义画布批量修改工具的契约:支持批量更新已有元素、批量删除并级联清理连线引用;dry-run 模式校验参数但不写画布。所有操作经 Tool Registry 统一执行,以事务落盘、可追溯可撤销。

## Requirements

### Requirement: 批量更新已有元素

系统必须（MUST）提供 `update_elements`，按真实 elementId 批量更新位置、尺寸、文本、图形种类和样式；每个 update 至少提供一个 patch 字段；所有 update 必须在一条归因事务中原子应用。

#### Scenario: 更新文本与位置
- **WHEN** 调用 `update_elements` 更新现有文本元素的 text 与 position
- **THEN** 元素 ID 不变，文本与位置更新，画布元素数不增加

#### Scenario: 不存在的 elementId
- **WHEN** updates 引用当前文档不存在的 elementId
- **THEN** 返回 `invalid_params` 与 JSON Pointer，画布不改变

### Requirement: 批量删除与级联

系统必须（MUST）提供 `delete_elements`，按真实 elementId 删除元素；删除节点时 store 必须（MUST）级联删除相关连线；dryRun 的 deletes 必须与执行后的级联 affectedIds 一致。

#### Scenario: 删除节点
- **WHEN** 删除一个被连线引用的节点
- **THEN** 节点与相关连线一起删除，不留下悬挂引用

### Requirement: dry-run 不写画布

工具 dryRun 必须（MUST）执行与 execute 相同的结构/语义校验，返回计划但不得（MUST NOT）写 store 或产生事务。

#### Scenario: 删除 dry-run
- **WHEN** 对含连线的节点调用 delete_elements dryRun
- **THEN** 返回节点与级联连线的删除计划，画布状态不变

### Requirement: 连接画布已有元素

系统必须（MUST）提供 `connect_elements` 工具，按画布中已有的真实 `fromId` 与 `toId` 批量创建 `connector`；只允许连接可见节点（`text`、`shape`、`image`），禁止自环、悬挂引用、指向 `connector` 或 `scene` 以及重复冗余连线；未显式指定锚点时按两端元素中心相对方向自动推导四向正交锚点；所有连线必须（MUST）作为一条归因事务原子写入，`dryRun` 共享校验并产出创建计划而不修改画布。

#### Scenario: 自动推导正交锚点连接两个图形
- **WHEN** 调用 `connect_elements` 连接横向排列的节点 A 与节点 B 且未传锚点参数
- **THEN** 产出一条包含单个 `connector` 创建操作的事务，起点锚点推导为 `right`、终点锚点推导为 `left`，`affectedIds` 返回新建连线真实 ID

#### Scenario: 拒绝自环与非法目标类型
- **WHEN** `connections` 中存在 `fromId === toId`、引用不存在 ID 或指向 `connector`/`scene`
- **THEN** 返回 `invalid_params` 与出错条目 JSON Pointer，整批请求均不写入画布

#### Scenario: connect_elements dry-run 不修改画布
- **WHEN** 对合法连接请求调用 `registry.dryRun`
- **THEN** 返回包含预创建连线信息的 `PlannedChanges.creates`，画布文档与事务记录保持不变

### Requirement: analyze_reference 工具在 dryRun 与 execute 阶段须保持一致的 URL 协议校验
`src/tools/builtin/analyze-reference.ts` 的 `dryRun` 与 `execute` MUST 使用相同的 `http(s)` URL 校验规则，对空字符串或非 `http(s)` 协议（如 `javascript:`、`file:`）统一返回 `code: 'invalid_params'`、`path: '/imageUrl'`；其离线单元测试须覆盖全部执行、降级、错误与预览分支（分支覆盖率 `100%`）。

#### Scenario: dryRun 阶段传入非 http(s) URL
- **WHEN** 调用 `analyzeReferenceHandler.dryRun` 且 `imageUrl` 为 `file:///etc/passwd` 或 `javascript:alert(1)`
- **THEN** 返回 `{ kind: 'error', error: { ok: false, code: 'invalid_params', path: '/imageUrl', ... } }`，而非放行为可执行计划

### Requirement: 自由建图声明式自动布局、自适应尺寸与防重叠
`create_elements` 必须（MUST）支持可选顶层参数 `layout`（`'none' | 'layered-lr' | 'layered-tb' | 'radial' | 'grid'`）、`autoSize`（按文本自动撑开最小可读尺寸）与 `avoidOverlap`（自动推开批内重叠及存量画布元素冲突），并支持连线元素可选 `text`、`fromAnchor`、`toAnchor` 字段。当显式指定非 `'none'` 的 `layout` 时，文本与图形元素可省略 `position` 与 `size`，由布局引擎在逻辑画布安全区内确定性计算互不重叠的坐标与尺寸；未指定 `layout` 且未使用插入或局部附注模式时必须（MUST）保持既有精确坐标与必填校验契约不变。

#### Scenario: 自由架构图声明 layered-lr 自动排版零重叠
- **WHEN** 模型调用 `create_elements` 传入 `layout: 'layered-lr'`、若干省略 `position`/`size` 的混合形状节点（含 `rectangle`/`diamond`/`circle`）与带 `text` 标签的连线
- **THEN** 工具在安全区内自动按文本测算尺寸并按拓扑层级从左到右排布，所有节点互不重叠，以单条归因事务原子落库

#### Scenario: 手写坐标开启 avoidOverlap 自动避让重叠
- **WHEN** 模型调用 `create_elements` 传入 `avoidOverlap: true` 且两个图形初始坐标重叠
- **THEN** 工具在写入前自动推开重叠节点并保持在安全区内，不产生重叠遮挡

#### Scenario: 在已有流程步骤前插入节点

- **WHEN** create_elements 的顶层 insertMode 为 before，elements 只含一个带唯一 tempId、text 和 anchorId 的 shape，anchorId 是原步骤真实 ID
- **THEN** 工具 MUST 依据目标位置和入边计算坐标。size 可选，显式 position、非 none 布局、关闭避让、受限局部编辑以及无法判定的主轴均在预览和执行时拒绝
- **AND** 正向入边按最终端点复核锚点和路径。能从原步骤到达的下游返回边保留原指向，即使该边使用与主线相同的锚点。前插路径沿主轴折返时整笔拒绝
- **AND** 即使下游节点折回到目标左侧或上方，也按有向可达性识别回边。只有回边、没有明确正向前驱时，整笔拒绝
- **AND** 以实际箭头判定入边和可达性。仅起点箭头指向目标时必须正确改接或整笔拒绝，关系方向不明确时禁止部分改接

#### Scenario: 插入周计划只顺延确定的后继

- **WHEN** 在周计划中插入新阶段，原计划还有相连的普通节点或其他计划
- **THEN** 工具 MUST 按实际箭头跟踪有明确方向的周次后继，方向歧义时整笔拒绝。W3C 等普通词不作为周次，保留其原文和位置
- **AND** 半角与全角范围的两端均须顺延，周次倒退或区间逆序时拒绝。原图未变时拆出的节点和连线应复用试算 ID，在最终布局上检查路径和标签
- **AND** 折行后从右向左推进的周计划在同一行继续向左插入，旧阶段与批注沿该方向顺延

### Requirement: 连接工具按实际关系去重

工具 SHALL 按可见方向和标签判断连线是否重复，试算和执行使用同一规则。

#### Scenario: 端点与箭头同时反转

- **WHEN** 同一批创建的连线或画布上已有的连线使用了相反的端点顺序和相反的箭头，表达相同方向和相同标签
- **THEN** 拒绝整批重复请求，保留原图和临时引用。方向实际相反或业务标签不同的关系可以创建

#### Scenario: 只提供起点箭头字段

- **WHEN** 两个工具传入相同的起点箭头并省略终点箭头
- **THEN** 普通连线按默认开启的终点箭头判断可见方向，显式传入 false 时保留反向语义，跨工具去重结果一致。对阵树与泳道沿用各自布局的默认箭头，预检按最终方向判断重复

#### Scenario: 反向存储的路径高亮与分层

- **WHEN** 存储顺序为 B 至 A 的连线仅开启起点箭头，用户要求按 A 至 B 高亮或分层
- **THEN** 创建、更新与整理以 A 至 B 判断路径与依赖，保留线的原始端点及锚点含义

### Requirement: 工具参数契约一致

工具 SHALL 以标准 JSON Schema 表达模型可见的条件必填项、字段类型与数组边界，执行前按同一语义校验。

#### Scenario: 对照模型描述与执行校验

- **WHEN** 分别提供普通节点、临时连线、路径高亮、普通更新、连接、排版、删除和导图参数的合法样本及缺字段或越界样本
- **THEN** 对同一结构约束，两端的通过与拒绝一致，失败可定位且不提交部分写入

### Requirement: 泳道纠正保留列与行头的含义

系统 MUST 在泳道行列数不匹配时提示模型核对阶段、总标题和逐行排列顺序。

#### Scenario: 总标题混入阶段
- **WHEN** 模型提供五条文字和十五张卡片，可能包含独立总标题或缺失行头
- **THEN** 反馈同时说明四阶段带总标题和五阶段缺少行头的两种调整方法，重试前整批零写入

### Requirement: 限定提及目标的原子编辑

用户点名并明确只改所指元素时，画布工具 MUST 在试算和执行阶段保护其余存量元素，含自动布局产生的位移与删除级联。新增说明 MUST 放在目标旁的可用空间内，并完整落在目标所属分栏内。

#### Scenario: 右栏 Redis 与 Kafka 补充说明
- **WHEN** 用户点名右栏两个节点并要求不动其余节点，模型为说明提供左栏坐标
- **THEN** 说明在右栏目标附近空位落地，其他已有元素的属性和坐标均保持原值，若无空位则整批拒绝并说明原因

#### Scenario: 混合更新包含未点名节点
- **WHEN** 模型尝试同时更新已点名 Redis 和未点名 MySQL
- **THEN** 试算和提交都返回包含 MySQL 名称的拒绝原因，事务数不增加

#### Scenario: 整行卡片占满分栏
- **WHEN** 提及节点旁没有足够空位放置独立说明
- **THEN** 拒绝整批创建并提供原卡片 ID，引导模型在用户允许时更新原卡片文字。后续更新仍需通过分栏、碰撞和范围检查

#### Scenario: 普通提及用于参考
- **WHEN** 用户只将 @ 节点作为参考，明确要求整理全图
- **THEN** 工具允许按现有排版规则处理其他节点

### Requirement: 增量编辑保留已有行列关系

工具 MUST 保持水平里程碑主轴及泳道行对应关系，非层级人物关系网 MUST 支持分散布局。

#### Scenario: 行中增加里程碑
- **WHEN** 在 W5–6 和 W7–8 之间插入 PoC
- **THEN** 下游列沿 X 轴顺延，原里程碑同高，说明跟随对应列

#### Scenario: 插单后核对依赖关系
- **WHEN** 原主线已连接相邻里程碑，插单后将其拆为两段
- **THEN** 工具向模型回传两段实际连线的 ID、端点和标签，支持在原边上修改标签

#### Scenario: 已经折行的时间轴
- **WHEN** 原路线图存在从右向左的第二行，锚点右侧没有后继节点
- **THEN** 根据已有有向连线确定后继，保持当前行的方向和主轴，插入点的批注与里程碑同列，撤回后恢复原有端点

#### Scenario: 展开三泳道第四列
- **WHEN** 在原卡片下新增各泳道的阶段详情
- **THEN** 详情按所在行展开，后续泳道保留列对齐，详情与旧卡片互不覆盖

#### Scenario: 分多批向同列追加详情
- **WHEN** 原列已有按行展开的详情，再次向其中一行补充卡片
- **THEN** 从该行末尾继续追加，后续泳道和所属详情一起顺延，遇到带连线的独立卡片冲突则整批拒绝

#### Scenario: 九人多向关系网
- **WHEN** 在放射布局中提供存在多向关系和环路的九个角色
- **THEN** 角色在两个方向分散成网，卡片互不遮挡

### Requirement: 空间快检覆盖轴标签压框与重复孤立节点

空间快检 SHALL 报告压住分区边框的轴标签及重复孤立悬浮节点，供模型定位并修正。

#### Scenario: 四象限轴标签压住边框
- **WHEN** 四象限图中轴标签贴住底框边界
- **THEN** 空间告警标出冲突元素

#### Scenario: 重复悬浮副本
- **WHEN** 图中存在同名节点的多余孤立悬浮副本
- **THEN** 快检提示核实副本，保留同名且具有独立连接的正常节点含义

#### Scenario: 结构评分与空间快检不一致
- **WHEN** 结构检查得分为 100，但全图快检仍有告警
- **THEN** inspect_canvas 摘要和离线复检回复 SHALL 指出剩余空间问题，避免宣称满分或无重叠
- **AND** 修复后全图复检通过时可恢复原有评分摘要
