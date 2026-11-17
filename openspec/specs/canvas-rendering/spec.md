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
