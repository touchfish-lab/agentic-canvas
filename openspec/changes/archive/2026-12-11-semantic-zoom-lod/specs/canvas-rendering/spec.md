## ADDED Requirements

### Requirement: 三级语义缩放文本层级

画布渲染器必须（MUST）按视口 `scale` 切换三档细节层级：远景（`scale` 小于 `LOD_FAR_SCALE`）只显示色块与标题首行且标题字号按 `1/scale` 补偿保证屏幕上可读；中景（`LOD_FAR_SCALE` 至 `LOD_NEAR_SCALE` 之间）显示标题与一行摘要（超出省略）；近景（`scale` 不小于 `LOD_NEAR_SCALE`）显示完整文本。阈值与字号补偿系数必须（MUST）集中定义在一个常量文件中，且行为必须（MUST）随常量修改而变化。系统不得（MUST NOT）用 AI 生成摘要，不得（MUST NOT）改动缩放交互本身与缩放范围。

#### Scenario: scale 0.3 / 0.7 / 1.2 的文本层级

- **WHEN** 同一节点分别在 `scale = 0.3`、`0.7`、`1.2` 下渲染
- **THEN** 文本分别为「标题首行」「标题 + 一行摘要」「全文」，远景字号补偿与常量一致

#### Scenario: 阈值常量调整后行为随之变化

- **WHEN** 修改 `LOD_FAR_SCALE` / `LOD_NEAR_SCALE` 常量并重新运行常量驱动单测
- **THEN** `resolveLod` 与 `lodDisplayText` 的边界结果按新阈值变化

#### Scenario: 远景放大标签不劫持交互且对齐边不跳移

- **WHEN** 视口 `scale` 小于 `LOD_FAR_SCALE` 且补偿后的标签超出元素真实 `size`
- **THEN** 放大标签层不接收指针事件，点击 / 拖拽按真实 `size` 命中；左 / 右对齐文本分别固定左 / 右边缘，图形标签约束在节点内单行省略

### Requirement: 远景连线收敛与导出恒定近景

远景时连线必须（MUST）变细且不得（MUST NOT）渲染连线标签；Scene Frame 若存在则远景必须（MUST）只显示标题。SVG / PNG 导出必须（MUST）始终按近景全文输出，不受当前缩放影响，且不得（MUST NOT）改变导出下载链路的同步契约。

#### Scenario: 远景下导出全文

- **WHEN** 用户在远景状态导出 SVG 与 PNG
- **THEN** 导出内容包含节点全文与近景字号、不含远景连线收敛的精简文本，且元素几何与近景导出一致

#### Scenario: 远景连线标签不渲染

- **WHEN** 视口 scale 小于 `LOD_FAR_SCALE` 且画布存在带标签连线
- **THEN** 连线可见描边变细，DOM 中不存在该连线的标签组
