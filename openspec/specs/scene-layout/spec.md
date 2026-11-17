# scene-layout Specification

## Purpose
结构化场景内容的模板与确定性布局。本规格约束 SceneSpec 的语义字段(不要求模型提供坐标)、写入前的边界 / ID / 引用 / 重叠校验、单事务写入、scene 持久化与 reflow,以及 mindmap / product-poster / comparison-table / timeline 四类模板的排布约定;不定义渲染层细节与用户手势。

## Requirements

### Requirement: 结构化场景内容

系统必须（MUST）接受结构化的 product-mindmap SceneSpec，把 intro、branches、specs、suitableFor 作为不同语义字段处理；不得（MUST NOT）要求模型提供画布坐标。

#### Scenario: 产品介绍
- **WHEN** 模型提交 title/intro/root/branches/specs

- **THEN** 布局引擎生成标题、结构树、参数卡与结论胶囊，模型不传 position/size

### Requirement: 确定性布局与数据安全

布局必须（MUST）在写入前校验画布边界、元素 ID 唯一、connector 引用和节点重叠；任何校验失败必须（MUST）整场拒绝。

#### Scenario: 已有元素冲突
- **WHEN** 生成场景与当前画布已有非连线元素重叠

- **THEN** create_scene 返回错误，不写 store，不覆盖已有元素

### Requirement: 不生成整屏占位内容

系统必须（MUST）拒绝把参数值写成“待确认/未知/暂无”等占位符；没有可靠资料时必须（MUST）先获取来源或只生成已确认部分。

#### Scenario: 全部参数未知
- **WHEN** 模型提交的 specs 中参数值为“待确认”
- **THEN** create_scene 返回 invalid_params，不写 store，并提示先获取产品资料

### Requirement: 单事务写入

create_scene 必须（MUST）把整个场景作为一条归因事务提交；dryRun 必须（MUST）只产出计划。

#### Scenario: dryRun
- **WHEN** 调用 create_scene 的 dryRun

- **THEN** 返回 creates 清单，store 元素与事务数保持不变

### Requirement: 图片与海报模板

系统必须（MUST）支持 image 元素与 product-poster；图片 URL 只允许 http(s)/data:image，渲染失败不得破坏布局。

#### Scenario: 真实产品图
- **WHEN** create_scene 传入 product-poster 和真实图片 URL
- **THEN** 画布出现 image 元素，海报包含标题、价格、卖点与参数卡

### Requirement: 多产品对比表

系统必须（MUST）支持 comparison-table，2–7 列、1–12 行，列宽/行高自动填充画布并生成表头、斑马纹和备注。

#### Scenario: 羽毛球拍横评
- **WHEN** create_scene 传入 comparison-table 与 7 列 11 行数据
- **THEN** 画布生成铺满安全区的表格，表头深色、行交替背景、备注在底部

### Requirement: 时间线模板

系统必须（MUST）支持 timeline:2–6 个事件、左侧时间轴卡片、右侧亮点/参数，事件高度按详情文本测量，内容不得溢出卡片。

#### Scenario: 林李大战
- **WHEN** create_scene 传入 timeline 与 5 个赛事事件
- **THEN** 左侧生成完整时间轴卡片，底部事件仍在卡片安全范围内

### Requirement: 场景持久化与重排

系统必须（MUST）把 SceneSpec 持久化在隐藏 scene 元素中,子元素必须（MUST）带 sceneId;reflow_scene 必须（MUST）按 spec 重新布局并在一条事务中替换旧子元素,不得把场景变成一次性散元素。

#### Scenario: 重排时间线
- **WHEN** 用户修改 scene.spec 后调用 reflow_scene
- **THEN** sceneId 不变,旧子元素被替换,新布局保持同一场景句柄
