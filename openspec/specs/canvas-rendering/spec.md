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
画布导出工具在序列化含 `<foreignObject>` 文本标签的 SVG 时，必须（MUST）为内部 HTML 根节点补齐 `http://www.w3.org/1999/xhtml` 命名空间，确保导出的独立 `.svg` 与经浏览器图像解码渲染的 `.png` 位图保留可见文本；同时工作台必须（MUST）支持一键导出包含当前画布文档、归因事务历史、选中态与会话事件的脱敏故障复现包（`.repro.json`）供自动化回归测试直接加载。

#### Scenario: 真机导出独立 SVG 与高清 PNG 位图
- **WHEN** 画布包含带文本的图形或自由文本元素并触发导出 SVG 或导出 PNG
- **THEN** 导出的 SVG 字符串在 `<foreignObject>` 内携带 XHTML `xmlns` 属性，且真实浏览器中导出的 PNG 具有合法 PNG 文件签名

#### Scenario: 导出并回放故障复现快照
- **WHEN** 用户在工作台导出菜单触发导出故障复现包并将其放入回归快照目录
- **THEN** 导出的 JSON 包含合法文档与事务流且不含任何服务端密钥，自动化回归套件可无损加载并验证渲染通过
