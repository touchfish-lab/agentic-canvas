## ADDED Requirements

### Requirement: 平滑三次贝塞尔连线渲染
画布渲染器必须（MUST）支持连线样式 `pathStyle: 'bezier'`，以平滑三次贝塞尔曲线绘制起止锚点之间的路径，并同步提供精确曲线中点用于标签与归因徽章定位；未指定 `pathStyle` 时必须（MUST）保持既有圆角折线渲染不变。

#### Scenario: 思维导图曲线连线渲染
- **WHEN** 画布包含 `style.pathStyle === 'bezier'` 的连线元素
- **THEN** 渲染出的 SVG `<path data-role="connector-line">` 使用三次贝塞尔命令（`C`），且标签与点击热区沿同一曲线路径对齐

## MODIFIED Requirements

### Requirement: 三级语义缩放文本层级

画布渲染器必须（MUST）按视口 `scale` 切换三档细节层级：远景（`scale` 小于 `LOD_FAR_SCALE`）只显示色块与标题首行且标题字号按 `1/scale` 补偿保证屏幕上可读；中景（`LOD_FAR_SCALE` 至 `LOD_NEAR_SCALE` 之间）显示标题与一行摘要（超出省略）；近景（`scale` 不小于 `LOD_NEAR_SCALE`）显示完整文本。`LOD_NEAR_SCALE` 默认值必须（MUST）不高于 `0.65`，确保常规全画布自动适配缩放（`70%–95%`）显示完整文本而不被中景摘要截断。阈值与字号补偿系数必须（MUST）集中定义在一个常量文件中，且行为必须（MUST）随常量修改而变化。系统不得（MUST NOT）用 AI 生成摘要，不得（MUST NOT）改动缩放交互本身与缩放范围。

#### Scenario: scale 0.3 / 0.7 / 1.2 的文本层级

- **WHEN** 同一节点分别在 `scale = 0.3`、`0.7`、`1.2` 下渲染
- **THEN** `0.3` 渲染「标题首行」且远景字号补偿与常量一致，`0.7` 与 `1.2` 均不小于 `LOD_NEAR_SCALE` 并渲染「全文」

#### Scenario: scale 0.3 / 0.5 / 0.75 的文本层级

- **WHEN** 同一节点分别在 `scale = 0.3`、`0.5`、`0.75` 下渲染
- **THEN** 文本分别为「标题首行」「标题 + 一行摘要」「全文」，远景字号补偿与常量一致

#### Scenario: 阈值常量调整后行为随之变化

- **WHEN** 修改 `LOD_FAR_SCALE` / `LOD_NEAR_SCALE` 常量并重新运行常量驱动单测
- **THEN** `resolveLod` 与 `lodDisplayText` 的边界结果按新阈值变化

#### Scenario: 远景放大标签不劫持交互且对齐边不跳移

- **WHEN** 视口 `scale` 小于 `LOD_FAR_SCALE` 且补偿后的标签超出元素真实 `size`
- **THEN** 放大标签层不接收指针事件，点击 / 拖拽按真实 `size` 命中；左 / 右对齐文本分别固定左 / 右边缘，图形标签约束在节点内单行省略
