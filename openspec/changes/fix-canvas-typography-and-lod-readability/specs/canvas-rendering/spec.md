## MODIFIED Requirements

### Requirement: 三级语义缩放文本层级

画布渲染器必须（MUST）按视口 `scale` 切换三档细节层级：远景（`scale` 小于 `LOD_FAR_SCALE`）只显示色块与标题首行且标题字号按 `1/scale` 补偿保证屏幕上可读；中景（`LOD_FAR_SCALE` 至 `LOD_NEAR_SCALE` 之间）两行以内显示标题与摘要，三行及以上保留前三个非空行，每行最多 36 个码点；近景（`scale` 不小于 `LOD_NEAR_SCALE`）显示完整文本。默认远景与近景阈值分别为 0.22 和 0.5。阈值与字号补偿系数必须（MUST）集中定义在一个常量文件中，且行为必须（MUST）随常量修改而变化。系统不得（MUST NOT）用 AI 生成摘要，不得（MUST NOT）改动缩放交互本身与缩放范围。

#### Scenario: scale 0.3 / 0.7 / 1.2 的文本层级

- **WHEN** 同一四行节点分别在 `scale = 0.3`、`0.7`、`1.2` 下渲染
- **THEN** 文本分别为「前三行」「全文」「全文」。低于 22% 时仅保留标题首行并按常量补偿字号，25% 时保留前三行和连线标签

#### Scenario: 阈值常量调整后行为随之变化

- **WHEN** 修改 `LOD_FAR_SCALE` / `LOD_NEAR_SCALE` 常量并重新运行常量驱动单测
- **THEN** `resolveLod` 与 `lodDisplayText` 的边界结果按新阈值变化

#### Scenario: 远景放大标签不劫持交互且对齐边不跳移

- **WHEN** 视口 `scale` 小于 `LOD_FAR_SCALE` 且补偿后的标签超出元素真实 `size`
- **THEN** 放大标签层不接收指针事件，点击 / 拖拽按真实 `size` 命中；左 / 右对齐文本分别固定左 / 右边缘，图形标签约束在节点内单行省略

#### Scenario: scale 0.3 / 0.5 / 0.75 的文本层级

- **WHEN** 同一四行节点分别在 `scale = 0.3`、`0.5`、`0.75` 下渲染
- **THEN** 第一档保留前三行，后两档均渲染全文。
