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

- **WHEN** 生成场景与已有可见内容重叠且未明确指定续画
- **THEN** create_scene 返回错误，不写 store，不覆盖已有元素

#### Scenario: 指定续画

- **WHEN** 非时序图显式传 placement=below
- **THEN** 在全部已有可见内容下方预留 80px，复核最终布局和冲突再写入，失败时整场拒绝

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

系统必须（MUST）支持 timeline:2–24 个事件、左侧时间轴卡片、右侧亮点/参数，事件高度按详情文本测量，内容不得溢出卡片。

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
系统必须（MUST）支持 `mindmap` 场景模板，接受 `title`、可选 `subtitle`、`root`、可选 `layout`（`'balanced' | 'right' | 'tree' | 'fishbone'`）与 2–10 个支持递归 `children`（总深度不超过 3 级）的 `branches`，不得（MUST NOT）强制要求提供产品规格 `specs`。布局引擎必须（MUST）根据文本长度与层级动态计算节点尺寸与位置，通过边界、ID 唯一、连线引用和零重叠校验，并在双翼、向右布局输出平滑贝塞尔曲线连线（`pathStyle: 'bezier'`）。

#### Scenario: 组织树和鱼骨图的分支预算

- **WHEN** 使用 tree 或 fishbone 创建思维导图
- **THEN** 工具 MUST 明示根节点另计的 48 个分支节点上限，沿用 validateSceneSpec 的集中校验。完整统计分支后、布局前检查上限。超过上限时预览和提交均拒绝写入，并提示分支总数与至少需要精简的数量
- **AND** 一级最多 10 项，每个节点最多 6 个子节点。超过总预算时指出首个超限分支的参数路径

#### Scenario: 多层级双翼思维导图
- **WHEN** 调用 `create_scene` 传入 `template: 'mindmap'`、中心主题 `root` 与含多级 `children` 的 6–8 个分支
- **THEN** 布局引擎在安全区内生成左右双翼对称分布的中心节点、一级分支与二级子节点，节点互不重叠、连线使用平滑贝塞尔曲线，且不生成无关的「参数速览」卡片

#### Scenario: 向右展开思维导图与重排
- **WHEN** 用户在 `SceneEditor` 或通过 `reflow_scene` 将 `mindmap` 切换为 `layout: 'right'` 并修改分支后重排
- **THEN** 保持原 `sceneId` 不变，在一条事务中替换旧子元素并按向右树状层级重新布局

### Requirement: 结构化场景文本与关系布局

结构化场景布局 MUST 为标题、说明、时间标签、阶段行列标题分配可容纳其文本的几何区域。泳道中的每个任务必须归属正确行列，时间线事件顺序必须保持单调，子节点不得覆盖容器标题带。布局 MUST 使用自然留白和清晰的文字层级，并在空间不足时扩张画布或返回可理解的失败结果。

#### Scenario: 时间线长标题与年份标签

- **WHEN** 时间线包含长主标题、副标题和四位年份
- **THEN** 标题与副标题之间无相交，年份标签留在所属事件卡片及阶段区域内，事件顺序连续可读

#### Scenario: 容器标题与内部节点

- **WHEN** 带标题的容器框内包含一行或多行子卡片
- **THEN** 容器标题完整显示在专属标题带内，任何子卡都不覆盖标题文字
- **AND** 当后加底框或旧文档的顶部空间被子卡占据时，在框内选用可容纳说明的空白区，保留子卡位置。新增底框没有可用区域时整批拒绝
- **AND** 向已有容器同批添加多张子卡时，标题留白所需的位移 MUST 保持同组相对位置。移动导致越界或新增碰撞时整批拒绝
- **AND** 外层底框 MUST 绘制在内部底框下方，后加的不透明外框也须保留内框标题可见

#### Scenario: 多列泳道标签与任务

- **WHEN** 生成五泳道、七周网格及长活动标签
- **THEN** 周列中心与对应任务中心偏差不超过 4px，所有任务保留原时间列与泳道归属，标签不跨越相邻列边界

#### Scenario: 七周甘特图与五条泳道

- **WHEN** 甘特图配置 7 周、5 条泳道、跨周任务和里程碑
- **THEN** 周刻度、任务起止边界和泳道行头使用同一网格，里程碑中心与结束周中心偏差不超过 4px，重叠任务分行显示

#### Scenario: 鱼骨归因与组织架构

- **WHEN** 使用 fishbone 或 tree 版式表达根因、验证便签、汇报层级和团队归属
- **THEN** 鱼骨图保留横向主骨与交替鱼刺，组织图按父节点分组并让同级团队对齐，强调节点不得覆盖相邻内容

#### Scenario: 跨图续画与路线图插单

- **WHEN** 在已有内容下创建结构化子图，或在折行路线图的跨行阶段间插入里程碑
- **THEN** 子图整体落在无冲突区域，插入节点保持在指定时间顺序，旧依赖边由连续的新路径替代且不保留重复边
- **AND** 通过 roadmap 布局创建的周计划插单后，唯一匹配原总周数的标题随最后一个阶段更新，包括与首列对齐的短标题

#### Scenario: 事件分期与排期更新

- **WHEN** 12 个时间线事件按相邻同名阶段分组，或六周甘特图通过完整内容重排延至七周
- **THEN** 每个事件只属于指定的阶段，各阶段标题与内容分离，甘特图按新周次和任务区间同步重建任务条及里程碑

#### Scenario: 数据流与对比图

- **WHEN** V2回归02、V2拓展16、V3新增05 按数据流布局
- **THEN** 除明确返回上游的重试或回滚边外，主线沿指定主轴单调前进，所有边保留语义端点，路径避开非端点卡片
- **AND** 按每条输入边的 ID 和有向端点校验文档坐标中的节点中心，横向取 x、纵向取 y。三个场景中仅允许 V3新增05 的 Rollback → Build Docker image 逆向，浏览器另行核对 SVG 端点和路径

#### Scenario: 显式流程的长链

- **WHEN** 使用 flowRole 描述步骤，并指定 layered-lr 或 layered-tb 生成超过八层的流程图
- **THEN** 流式预览与提交 MUST 依照指定主轴展开正向依赖。普通无角色的长链仍允许紧凑折行

#### Scenario: 在并行汇合后插入步骤

- **WHEN** 在横向或纵向流程图的汇合节点前插入一步，例如在 CI/CD 的构建前加入扫描
- **THEN** 所有正向入边 MUST 以原 ID 和标签改接新步骤，新步骤只创建一条通往原节点的边。原节点、出边和从下游返回的回滚关系保留，撤销整笔恢复原图
- **AND** 省略锚点或使用 auto 锚点的已有连线按画布渲染的端点方向判定，显式锚点在新端点处按实际位置复核
- **AND** 无法确定主轴、端点缺失或顺移产生碰撞时，预览与执行均拒绝，不写入部分改动

#### Scenario: 场景外部关系

- **WHEN** 场景重排后旧节点仍被外部连线引用
- **THEN** MUST 保留可唯一识别的端点和外部线，无法识别或与其他内容冲突时整场拒绝
- **AND** 解绑或重新接线后，按真实端点判断跨框关系。仍标有原 sceneId 的跨框线须保留 ID 和端点，随重排解除错误归属，纳入路径及标签校验

#### Scenario: 外部连线随端点移动

- **WHEN** 同模板重排改变了外部连线端点的位置
- **THEN** MUST 按新位置计算路径和标签，允许连线经过端点所属容器，若穿过非端点卡片或标签遮挡内容，预览和提交均返回冲突且原文档不变

#### Scenario: 时序追加时原框内有独立卡片

- **WHEN** 追加消息前有人把独立卡片放入时序图的原有区域
- **THEN** MUST 按扩展后整框复核外部图元，预览与提交返回相同冲突 ID，原有生命线和消息不变

#### Scenario: 跨场景连线经过框内留白

- **WHEN** 重排或追加时序消息后，场景一端连接到框外节点
- **THEN** 只允许与框内端点连续相接的进出路径。路径出框后重新穿入、无关连线穿框、外部标签与场景框有面积交集时，预览与提交 MUST 指明冲突连线并保留原文档。沿边接触允许通过

### Requirement: 思维导图节点预算与超限反馈
`create_scene` 的 mindmap MUST 在写入前计算根节点、标题/说明子元素之外的语义图节点总数，并执行统一的 48 节点语义预算。超限 MUST 返回 `invalid_params`，错误需包含请求节点数、允许上限和需精简的最少数量，并询问用户是否精简；不得静默丢弃节点或写入部分场景。工具说明 MUST 暴露相同上限。

#### Scenario: 预算内创建
- **WHEN** mindmap 语义节点数为 47 或 48
- **THEN** 创建成功且场景写入为一个事务

#### Scenario: 超出预算拒绝且建议降级
- **WHEN** mindmap 语义节点数为 49 或 51
- **THEN** 返回包含实际数量、48 上限和可执行建议的错误，CanvasStore 不变

#### Scenario: 大图删减回归可执行
- **WHEN** 使用恰好 48 个分支节点的多层导图创建后请求删除第三级分支
- **THEN** 回归先确认初始场景创建成功，再验证真实删除与剩余图结构

#### Scenario: 长度与精简确认
- **WHEN** 一级分支超出普通导图的 2 至 10 或产品导图的 2 至 8，或子数组超过 6 项
- **THEN** 工具预检与执行返回相同数组路径，禁止部分写入。总数超限停止后提供主动确认精简的入口

#### Scenario: 两种删减操作均可撤销
- **WHEN** 用户删去第三级分支
- **THEN** 自由节点批删级联移除相关边，场景子元素拒绝直接删除并经整体重排删减，两条路径都能撤销和重做

### Requirement: 场景边界与布局测量一致

场景布局 SHALL 保留背景内边距，并在连线字体载入成功或失败时按浏览器最终字形刷新测量。

#### Scenario: 带背景图的时间轴

- **WHEN** 事件卡片超过初始场景高度
- **THEN** 扩展高度后所有卡片均在背景遮罩内，布局校验通过

#### Scenario: 连线字体不可用

- **WHEN** 标注字体延迟加载或加载失败
- **THEN** 加载结束后重新计算标签布局，失败时按备用字体完成测量

### Requirement: 高密度思维导图动态扩张画幅
`mindmap` 布局引擎必须（MUST）保底 `1200×800` 画幅，并在一级分支或二级叶子数量较多时按节点自然高度与留白自动扩张 `layout.width` 与 `layout.height`，避免密集节点被强行压扁或字号过小，同时仍满足零重叠与安全边距校验。

#### Scenario: 8 分支 32 叶高密度思维导图自动扩张画幅
- **WHEN** 调用 `layoutMindmap` 排版包含 8 个一级分支与 32 个带说明二级叶子的导图
- **THEN** 产出的 `layout.height > 800` 或 `layout.width > 1200`，每个节点保持舒适可读高度且通过 `validateSceneLayout`
