## ADDED Requirements

### Requirement: 通用思维导图模板
系统必须（MUST）支持 `mindmap` 场景模板，接受 `title`、可选 `subtitle`、`root`、可选 `layout`（`'balanced' | 'right'`）与 2–10 个支持递归 `children`（总深度不超过 3 级）的 `branches`，不得（MUST NOT）强制要求提供产品规格 `specs`。布局引擎必须（MUST）根据文本长度与层级动态计算节点尺寸与位置，通过边界、ID 唯一、连线引用和零重叠校验，并输出平滑贝塞尔曲线连线（`pathStyle: 'bezier'`）。

#### Scenario: 多层级双翼思维导图
- **WHEN** 调用 `create_scene` 传入 `template: 'mindmap'`、中心主题 `root` 与含多级 `children` 的 6–8 个分支
- **THEN** 布局引擎在安全区内生成左右双翼对称分布的中心节点、一级分支与二级子节点，节点互不重叠、连线使用平滑贝塞尔曲线，且不生成无关的「参数速览」卡片

#### Scenario: 向右展开思维导图与重排
- **WHEN** 用户在 `SceneEditor` 或通过 `reflow_scene` 将 `mindmap` 切换为 `layout: 'right'` 并修改分支后重排
- **THEN** 保持原 `sceneId` 不变，在一条事务中替换旧子元素并按向右树状层级重新布局

## MODIFIED Requirements

### Requirement: 结构化场景内容

系统必须（MUST）接受结构化的 `product-mindmap` SceneSpec，把 intro、branches、specs、suitableFor 作为不同语义字段处理；不得（MUST NOT）要求模型提供画布坐标。右侧参数卡高度必须（MUST）贴合实际内容，避免底部结论胶囊上方出现大段空白，且多行简介与适合人群文本框必须（MUST）留足高度以保持正常可读字号。

#### Scenario: 产品介绍
- **WHEN** 模型提交 title/intro/root/branches/specs
- **THEN** 布局引擎生成标题、结构树、高度贴合内容的参数卡与结论胶囊，模型不传 position/size
