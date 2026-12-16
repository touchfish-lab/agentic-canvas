# canvas-rendering Specification

## Purpose
画布内容的最小可视化与用户创建入口:把 store 状态渲染为用户可见的 SVG 画布,让用户能亲手创建元素并看到 Agent 改写的实时结果。

## Requirements

### Requirement: 三类元素的 SVG 渲染
画布必须(SHALL)以 SVG 渲染 store 当前快照中的全部元素:文本元素渲染为带文本的容器、图形元素按其形状种类渲染、连线元素渲染为两端元素之间的连线。store 状态变化后,渲染必须(MUST)自动更新(订阅驱动),无需用户手动刷新。

#### Scenario: 元素创建后立即可见
- **WHEN** 一个文本元素通过事务写入 store
- **THEN** 画布上出现对应渲染,位置与尺寸和元素数据一致

#### Scenario: Agent 改写实时反映
- **WHEN** Agent 工具执行的事务被 store 应用
- **THEN** 画布渲染自动更新为新状态,新元素出现

### Requirement: connector 端点自动计算
连线元素的锚点为 `auto`(或缺省)时,渲染端点必须(MUST)根据两端元素的当前位置自动计算,被连接元素移动后连线跟随,无需修改连线自身数据。

#### Scenario: 移动被连接元素
- **WHEN** 用户或 Agent 移动一个被连线引用的元素
- **THEN** 该连线两端点重算并重绘,连线数据保持不变

### Requirement: 用户创建元素入口
用户必须(MUST)能通过画布界面创建元素(工具栏按钮或双击),创建走与 Agent 相同的事务写入路径(`origin: 'user'`),禁止绕过 store 的旁路写入。

#### Scenario: 双击创建文本
- **WHEN** 用户在画布空白处双击并输入文本
- **THEN** store 产生一条 `origin: 'user'` 的事务,画布出现该文本元素

### Requirement: 高亮与聚焦的视觉呈现
store 瞬态状态(highlight/focus)变化时,被标记的元素必须(MUST)呈现可区分的高亮/聚焦视觉效果;瞬态清除后恢复常态。

#### Scenario: 面板引用定位
- **WHEN** 对话面板点击引用触发 highlight
- **THEN** 对应元素呈现高亮样式,清除后恢复

### Requirement: 独立 SVG 与 PNG 导出的 XHTML 命名空间完整性及复现快照导出

画布导出工具在序列化含 `<foreignObject>` 文本标签的 SVG 时，必须（MUST）为内部 HTML 根节点补齐 `http://www.w3.org/1999/xhtml` 命名空间，确保导出的独立 `.svg` 与经浏览器图像解码渲染的 `.png` 位图保留可见文本；同时工作台必须（MUST）支持导出包含当前画布文档、归因事务历史、选中态与会话事件的脱敏故障复现包（`.repro.json`）供自动化回归测试直接加载；该入口必须（MUST）位于导出菜单底部默认收起的「开发者」分组内（命令面板条目带「开发者」标识），不得（MUST NOT）出现在默认展开的导出菜单中。

#### Scenario: 真机导出独立 SVG 与高清 PNG 位图

- **WHEN** 画布包含带文本的图形或自由文本元素并触发导出 SVG 或导出 PNG
- **THEN** 导出的 SVG 字符串在 `<foreignObject>` 内携带 XHTML `xmlns` 属性，且真实浏览器中导出的 PNG 具有合法 PNG 文件签名

#### Scenario: 导出并回放故障复现快照

- **WHEN** 用户在导出菜单展开「开发者」分组后触发导出故障复现包并将其放入回归快照目录
- **THEN** 导出的 JSON 包含合法文档与事务流且不含任何服务端密钥，自动化回归套件可无损加载并验证渲染通过

### Requirement: 工作台内画板外的元素照常渲染

工作台内的画板不得（MUST NOT）裁剪位于画板范围之外的元素：这些元素必须（MUST）与画板内的元素一样被渲染、可被点击命中，并可双击进入就地编辑；画板自身的圆角外观必须（MUST）保持不变（只有画布底色与底纹被裁成圆角）。独立导出的 SVG 与 PNG 的范围不变，仍为画板尺寸。

#### Scenario: 画板外的元素真实可见且可交互

- **WHEN** Agent 追加生成的元素位于画板下边缘之外，视图移动到这些元素所在的位置
- **THEN** 元素被完整绘制在画板之外的舞台背景上，在节点上做命中测试落在节点自身内；双击该节点会打开就地编辑框，且编辑框出现在该节点上

#### Scenario: 画板圆角与导出范围不变

- **WHEN** 画板上存在位于画板范围之外的元素
- **THEN** 画板四角仍是圆角，底色与底纹不溢出圆角；导出的 SVG 与 PNG 仍只覆盖画板尺寸的范围

### Requirement: 导出内容默认移除归因角标且可选保留

画布导出工具在序列化画布 SVG（供独立 `.svg` 文件与经图像解码生成的 `.png` 位图共用）时必须（MUST）默认移除元素上的归因角标（`data-role="attribution-badge"`，含「我 / AI」标记与归因描边），且不得（MUST NOT）改动连线、文字与图形的几何位置；调用方显式要求保留时必须（MUST）原样保留归因角标，使导出结果与画布当前呈现一致；PNG 生成失败时导出工具不得（MUST NOT）静默回落为不下载，必须（MUST）返回带原因的失败结果。

#### Scenario: 开关关闭时导出不含归因角标且几何位置不变

- **WHEN** 画布元素带有归因角标，并以默认（不保留角标）的方式导出 SVG 与 PNG
- **THEN** 导出的 SVG 中不含 `data-role="attribution-badge"`，每个元素分组内图形与文字标签的坐标、尺寸与保留角标时逐项一致，PNG 位图中角标所在区域不出现角标配色

#### Scenario: 开关打开时导出保留归因角标

- **WHEN** 以保留归因角标的方式导出 SVG 与 PNG
- **THEN** 导出的 SVG 在每个带归因的元素分组内包含 `data-role="attribution-badge"`，与画布当前呈现一致

#### Scenario: PNG 生成失败时返回原因且不产生下载

- **WHEN** 浏览器无法创建图像画布或无法解码画布图像时触发导出 PNG
- **THEN** 导出函数返回失败结果并给出面向用户的原因，不触发任何文件下载

### Requirement: 深色主题下导出背景与画布一致

在深色主题下导出 SVG 与 PNG 时（无论是否保留归因角标），导出内容的背景必须（MUST）与画布当前背景一致，不得（MUST NOT）变成白底或透明底。

#### Scenario: 深色主题下导出的 SVG 与 PNG 背景等于画布背景色

- **WHEN** 用户切换到深色主题预设后分别导出 SVG 与 PNG
- **THEN** SVG 中画布背景矩形的填充色等于该预设的画布背景色，PNG 左上角像素颜色与该背景色一致

### Requirement: Scene Frame 渲染层与导出净化

渲染层必须（MUST）在独立的 `data-layer="scene-frames"` 中按当前场景句柄派生 Frame，Frame 标题栏与「重排」按钮可独立捕获指针，边框与非交互文字不得（MUST NOT）遮挡节点拖拽。`serializeCanvasSvg` 必须（MUST）把该层作为编辑态瞬态层净化，保证 SVG / PNG 导出与悬停、选中、Frame 编辑态完全解耦。

#### Scenario: Frame 不遮挡节点拖拽且导出干净

- **WHEN** 画布显示 Frame 时用户拖动框内节点并导出 SVG
- **THEN** 节点拖拽正常提交位置事务，导出结果不含 Frame 层且节点几何与画布一致

### Requirement: 三级语义缩放文本层级

画布渲染器必须（MUST）按视口 `scale` 切换三档细节层级：远景（`scale` 小于 `LOD_FAR_SCALE`）紧凑卡片只显示色块与标题首行，标题字号按 `1/scale` 补偿，能容纳补偿后全文的多行卡片保留正文；中景（`LOD_FAR_SCALE` 至 `LOD_NEAR_SCALE` 之间）两行以内显示标题与摘要，三行及以上保留前三个非空行，每行最多 36 个码点；近景（`scale` 不小于 `LOD_NEAR_SCALE`）显示完整文本。默认远景与近景阈值分别为 0.22 和 0.5。阈值与字号补偿系数必须（MUST）集中定义在一个常量文件中，且行为必须（MUST）随常量修改而变化。系统不得（MUST NOT）用 AI 生成摘要，不得（MUST NOT）改动缩放交互本身与缩放范围。

#### Scenario: scale 0.3 / 0.7 / 1.2 的文本层级

- **WHEN** 同一紧凑四行节点分别在 `scale = 0.3`、`0.7`、`1.2` 下渲染
- **THEN** 文本分别为「前三行」「全文」「全文」。低于 22% 时仅保留标题首行并按常量补偿字号，25% 时保留前三行和连线标签

#### Scenario: 阈值常量调整后行为随之变化

- **WHEN** 修改 `LOD_FAR_SCALE` / `LOD_NEAR_SCALE` 常量并重新运行常量驱动单测
- **THEN** `resolveLod` 与 `lodDisplayText` 的边界结果按新阈值变化

#### Scenario: 远景放大标签不劫持交互且对齐边不跳移

- **WHEN** 视口 `scale` 小于 `LOD_FAR_SCALE` 且补偿后的标签超出元素真实 `size`
- **THEN** 放大标签层不接收指针事件，点击 / 拖拽按真实 `size` 命中；左 / 右对齐文本分别固定左 / 右边缘，图形标签约束在节点内，空间不足时单行省略

#### Scenario: scale 0.3 / 0.5 / 0.75 的文本层级

- **WHEN** 同一紧凑四行节点分别在 `scale = 0.3`、`0.5`、`0.75` 下渲染
- **THEN** 第一档保留前三行，后两档均渲染全文。

#### Scenario: 中景保留三行且逐行按码点截断

- **WHEN** 四行非空文本的前三行分别在第 36 个码点处包含非 BMP 字符且后面还有正文，视口从 20% 放大到 25%、40%、50%
- **THEN** 20% 显示完整首行且导出 SVG 保留全文。25% 与 40% 均仅显示前三行，每行恰好保留前 36 个码点。50% 再次显示全部四行

#### Scenario: 独立小字号远景补偿未触及上限

- **WHEN** 原字号 6px、宽 210 单位的独立文本分别处于 20% 和 21% 远景
- **THEN** 字号分别为 30px 和 28.6px，标签外框宽度分别为 1050 和 1000 单位，外框补偿不受字号舍入影响

#### Scenario: 远景保留有空间的正文
- **WHEN** 20% 缩放下的多行卡片可容纳补偿字号下的标题与正文
- **THEN** 两者均在原有卡片内显示，导出内容与近景一致

### Requirement: 远景连线收敛与导出恒定近景

远景时连线必须（MUST）变细且不得（MUST NOT）渲染连线标签；Scene Frame 若存在则远景必须（MUST）只显示标题。SVG / PNG 导出必须（MUST）始终按近景全文输出，不受当前缩放影响，且不得（MUST NOT）改变导出下载链路的同步契约。

#### Scenario: 远景下导出全文

- **WHEN** 用户在远景状态导出 SVG 与 PNG
- **THEN** 导出内容包含节点全文与近景字号、不含远景连线收敛的精简文本，且元素几何与近景导出一致

#### Scenario: 远景连线标签不渲染

- **WHEN** 视口 scale 小于 `LOD_FAR_SCALE` 且画布存在带标签连线
- **THEN** 连线可见描边变细，DOM 中不存在该连线的标签组

### Requirement: 画布流式生长虚影层渲染与收敛
`CanvasView` 必须（MUST）提供独立于真实元素层的流式虚影渲染层（`<g data-layer="streaming-ghosts" pointerEvents="none">`），以半透明虚线轮廓（约 40% 透明度）绘制当前正在流式生成的虚影节点，不得（MUST NOT）使用真实元素的 `data-element-id` 属性或拦截画布指针事件，且独立 SVG/PNG 导出必须（MUST）剔除该瞬态层。当工具执行成功并写入真实元素，或工具校验失败、被用户拒绝、回合中止/失败时，对应虚影必须（MUST）立即清空归零。

#### Scenario: 流式生成过程虚影逐个生长并在成功后替换为真实元素
- **WHEN** Mock Runtime 将含 5 个元素的 `create_elements` 参数分 5 段流式发出并最终执行成功
- **THEN** 画布虚影层中的虚影节点数依次呈现 1、2、3、4、5；工具执行完成后虚影数归零，画布真实元素数增加 5

#### Scenario: 工具校验失败时虚影清空且画布文档不变
- **WHEN** 流式参数已渲染出虚影节点，但最终收齐的参数触发工具校验错误
- **THEN** 虚影数立即归零，画布文档快照保持与调用前完全一致

#### Scenario: 导出 SVG 剔除流式虚影层
- **WHEN** 画布 SVG 树中存在 `data-layer="streaming-ghosts"` 节点时执行独立 SVG 导出
- **THEN** 导出结果不包含 `data-layer="streaming-ghosts"` 层

### Requirement: 远景 LOD 约束场景内密集文本包围盒

视口处于远景（`scale < LOD_FAR_SCALE`）时，属于结构化场景的 `TextElement`（`sceneId` 非空）必须（MUST）保持 `labelScale = 1` 并约束在节点框内，避免密集参数卡与表格行文字放大后重叠。独立文本维持远景放大补偿。进入中景或近景后，两类文字均使用元素自身的范围。

#### Scenario: 低缩放下渲染场景内文本元素

- **WHEN** 在 20% 缩放下同时渲染 13px 的场景内文字和独立文字
- **THEN** 两者均为远景，场景文字的 `data-lod-scale` 为 `1`，宽高等于元素自身尺寸，独立文字保留放大补偿。

#### Scenario: 放大到中景时收回自由文字的放大层

- **WHEN** 同一组文字从远景放大到 22% 或 27%，再放大到 50%
- **THEN** 前两档为中景，第三档为近景。场景文字和独立文字均不保留远景补偿属性，外接框恢复为各自原始尺寸。

### Requirement: 流式生长虚影文字严格裁剪在占位框内
流式生长虚影节点渲染文字时 SHALL 按虚影框宽度估算截断长度并通过 SVG `<clipPath>` 裁剪在虚线占位框内部。

#### Scenario: 窄虚影框渲染长文本
- **WHEN** 宽度为 `100` 的流式虚影节点携带 24 字长文案
- **THEN** 文本按框宽提前截断并绑定 `<clipPath>`，不横向溢出虚线框

### Requirement: 画布场景框提供直达场景编辑器的编辑按钮
当 `SceneFrameLayer` 传入 `onEditScene` 时，SHALL 在场景标题栏「重排」按钮左侧展示「编辑」按钮（`data-testid="scene-frame-edit"`），点击后触发 `onEditScene(sceneId)` 打开结构化场景编辑器。

#### Scenario: 点击场景框标题栏编辑按钮
- **WHEN** 用户点击画布场景框标题栏的「编辑」按钮
- **THEN** 触发 `onEditScene(scene.id)` 且不触发画布拖拽或重排

### Requirement: 改动回执描边发光层与原地删除红框层

`CanvasView` 必须（MUST）提供独立于真实元素层的改动回执瞬态发光层（`<g data-layer="change-receipt-glow" pointerEvents="none">`），分别以绿色描边标记新增元素、橙色描边标记修改元素、红色虚线轮廓标记原位被删区域并在约 3 秒内淡出；`serializeCanvasSvg` 必须（MUST）在独立 SVG / PNG 导出时剔除该瞬态层。`CanvasView` 的 `data-layer="dry-run-preview"` 层必须（MUST）精简为仅服务批量删除保护，为所有待删非连线元素渲染单一并集红色虚线包围框。

#### Scenario: 导出 SVG 自动剔除改动回执发光层

- **WHEN** 画布存在 `data-layer="change-receipt-glow"` 发光节点时执行独立 SVG 导出
- **THEN** 导出结果不包含 `data-layer="change-receipt-glow"` 层

#### Scenario: 批量删除预览仅渲染待删非连线元素并集红框

- **WHEN** `plannedPreview` 包含 3 个待删图形与 2 条级联连线
- **THEN** `data-layer="dry-run-preview"` 仅渲染覆盖 3 个待删图形的单一并集红色虚线矩形，不渲染新增或修改预览框

### Requirement: 平滑三次贝塞尔连线渲染
画布渲染器必须（MUST）支持连线样式 `pathStyle: 'bezier'`，以平滑三次贝塞尔曲线绘制起止锚点之间的路径，并同步提供精确曲线中点用于标签与归因徽章定位；未指定 `pathStyle` 时必须（MUST）保持既有圆角折线渲染不变。

#### Scenario: 思维导图曲线连线渲染
- **WHEN** 画布包含 `style.pathStyle === 'bezier'` 的连线元素
- **THEN** 渲染出的 SVG `<path data-role="connector-line">` 使用三次贝塞尔命令（`C`），且标签与点击热区沿同一曲线路径对齐

### Requirement: 节点换行和文字边缘

创建、更新和显示节点时必须（MUST）识别代码之外的无属性 br 换行标签，保留代码和转义文本。卡片文字必须（MUST）在左右内边距之间排版，切换行数时不得出现换行样式冲突。

#### Scenario: 菱形和代码卡片
- **WHEN** 写入 `评审会 <BR> 通过?`，更新为包含 `before.kind` 和 `before.result` 的多行代码并在 86%、100% 间缩放
- **THEN** 菱形显示两行，代码各行的首字完整且有左内边距，控制台没有换行样式冲突
