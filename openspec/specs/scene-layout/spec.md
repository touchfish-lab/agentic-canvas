# scene-layout Specification

## Purpose
结构化场景内容的模板与确定性布局。本规格约束 SceneSpec 的语义字段(不要求模型提供坐标)、写入前的边界 / ID / 引用 / 重叠校验、单事务写入、scene 持久化与 reflow,以及 mindmap / product-poster / comparison-table / timeline 四类模板的排布约定;不定义渲染层细节与用户手势。

## Requirements

### Requirement: 结构化场景内容

系统必须（MUST）接受结构化的 `product-mindmap` SceneSpec，把 intro、branches、specs、suitableFor 作为不同语义字段处理；不得（MUST NOT）要求模型提供画布坐标。右侧参数卡高度必须（MUST）贴合实际内容，避免底部结论胶囊上方出现大段空白，且多行简介与适合人群文本框必须（MUST）留足高度以保持正常可读字号。

#### Scenario: 产品介绍
- **WHEN** 模型提交 title/intro/root/branches/specs
- **THEN** 布局引擎生成标题、结构树、高度贴合内容的参数卡与结论胶囊，模型不传 position/size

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

### Requirement: 结构化场景无底板标题自适应画布主题色
结构化场景（`product-mindmap`、`comparison-table` 及无背景图的 `timeline`）直接绘制在画布背景上的主标题与副标题 SHALL 不硬编码深墨色，使其在浅色与深色画布主题下均继承 `canvasTheme.textColor` 保持清晰对比度；`product-mindmap` 参数卡底部结论胶囊高度 SHALL 足以容纳 100 字以内多行结论而不裁切。

#### Scenario: 深色画布渲染对比表与思维导图场景
- **WHEN** 在深色主题下渲染 `product-mindmap` 或 `comparison-table` 场景
- **THEN** 无底板主标题与副标题未硬编码 `#0f172a`，由渲染层按当前 `canvasTheme.textColor` 渲染清晰浅色文字

### Requirement: 场景持久化与重排

系统必须（MUST）把 SceneSpec 持久化在隐藏 scene 元素中,子元素必须（MUST）带 sceneId;reflow_scene 必须（MUST）按 spec 重新布局并在一条事务中替换旧子元素,不得把场景变成一次性散元素。

#### Scenario: 重排时间线
- **WHEN** 用户修改 scene.spec 后调用 reflow_scene
- **THEN** sceneId 不变,旧子元素被替换,新布局保持同一场景句柄

### Requirement: Scene Frame 轻量容器与归属边界呈现

结构化场景必须（MUST）在画布上呈现轻量 Frame，包含场景标题、细边框与「重排」按钮（`scene-frame` / `scene-frame-reflow`），包围盒必须（MUST）由仍归属该场景的子元素实时派生并随归属元素变化自动更新。Frame 必须（MUST）是独立渲染叠加层，不得（MUST NOT）带 `data-element-id`、不得（MUST NOT）参与选中 / 框选 / 命中测试、不得（MUST NOT）出现在 SVG / PNG 导出结果中。

#### Scenario: 一句话生成导图后出现包围全部场景元素的 Frame

- **WHEN** 用户通过 `create_scene` 生成一张结构化导图
- **THEN** 画布出现带标题的 `scene-frame`，其包围盒包含全部归属子元素，且不含任何 `data-element-id`

#### Scenario: Frame 编辑态不进入导出

- **WHEN** 画布显示 Scene Frame 时导出 SVG 与 PNG
- **THEN** 两份结果均不含 Frame 叠加层节点，元素几何与文本内容与画布元素一致

### Requirement: 框内一键重排仅作用于归属元素

Frame 的「重排」按钮必须（MUST）复用既有 `reflow_scene` 能力，只替换 `sceneId` 仍等于该场景 ID 的子元素；已解绑的自由图元不得（MUST NOT）被移动，只可参与既有重叠冲突检查。

#### Scenario: 拖出节点后重排保留手绘位置

- **WHEN** 用户把一个归属节点拖出 Frame 解绑后点击「重排」
- **THEN** 该节点坐标不变、框内其余节点按确定性布局引擎重排

### Requirement: 通用思维导图模板
系统必须（MUST）支持 `mindmap` 场景模板，接受 `title`、可选 `subtitle`、`root`、可选 `layout`（`'balanced' | 'right'`）与 2–10 个支持递归 `children`（总深度不超过 3 级）的 `branches`，不得（MUST NOT）强制要求提供产品规格 `specs`。布局引擎必须（MUST）根据文本长度与层级动态计算节点尺寸与位置，通过边界、ID 唯一、连线引用和零重叠校验，并输出平滑贝塞尔曲线连线（`pathStyle: 'bezier'`）。

#### Scenario: 多层级双翼思维导图
- **WHEN** 调用 `create_scene` 传入 `template: 'mindmap'`、中心主题 `root` 与含多级 `children` 的 6–8 个分支
- **THEN** 布局引擎在安全区内生成左右双翼对称分布的中心节点、一级分支与二级子节点，节点互不重叠、连线使用平滑贝塞尔曲线，且不生成无关的「参数速览」卡片

#### Scenario: 向右展开思维导图与重排
- **WHEN** 用户在 `SceneEditor` 或通过 `reflow_scene` 将 `mindmap` 切换为 `layout: 'right'` 并修改分支后重排
- **THEN** 保持原 `sceneId` 不变，在一条事务中替换旧子元素并按向右树状层级重新布局
