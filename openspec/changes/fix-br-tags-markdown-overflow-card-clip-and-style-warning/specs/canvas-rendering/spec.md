## ADDED Requirements

### Requirement: 节点换行和文字边缘

创建、更新和显示节点时必须（MUST）识别代码之外的无属性 br 换行标签，保留代码和转义文本。卡片文字必须（MUST）在左右内边距之间排版，切换行数时不得出现换行样式冲突。

#### Scenario: 菱形和代码卡片
- **WHEN** 写入 `评审会 <BR> 通过?`，更新为包含 `before.kind` 和 `before.result` 的多行代码并在 86%、100% 间缩放
- **THEN** 菱形显示两行，代码各行的首字完整且有左内边距，控制台没有换行样式冲突

## MODIFIED Requirements

### Requirement: 三级语义缩放文本层级

画布渲染器必须（MUST）按视口 `scale` 切换三档内容：远景（`scale` 小于 `LOD_FAR_SCALE`）显示色块与标题首行，标题字号按 `1/scale` 补偿；有足够空间容纳放大后全文的多行卡片保留正文。中景（`LOD_FAR_SCALE` 至 `LOD_NEAR_SCALE` 之间）显示标题与摘要；近景（`scale` 不小于 `LOD_NEAR_SCALE`）显示完整文本。阈值与字号补偿系数必须（MUST）集中定义在一个常量文件中，且行为必须（MUST）随常量修改而变化。系统不得（MUST NOT）用 AI 生成摘要，不得（MUST NOT）改动缩放交互本身与缩放范围。

#### Scenario: scale 0.3 / 0.7 / 1.2 的文本层级
- **WHEN** 同一紧凑节点分别在 `scale = 0.3`、`0.7`、`1.2` 下渲染
- **THEN** 在远景阈值 0.22 和近景阈值 0.5 下，文本分别为「标题 + 摘要」「全文」「全文」

#### Scenario: 阈值常量调整后行为随之变化
- **WHEN** 修改 `LOD_FAR_SCALE` / `LOD_NEAR_SCALE` 常量并重新运行常量驱动单测
- **THEN** `resolveLod` 与 `lodDisplayText` 的边界结果按新阈值变化

#### Scenario: 远景放大标签不劫持交互且对齐边不跳移
- **WHEN** 视口 `scale` 小于 `LOD_FAR_SCALE` 且补偿后的标签超出元素真实 `size`
- **THEN** 放大标签层不接收指针事件，点击与拖拽按真实 `size` 命中；左侧和右侧文字各自固定对应边缘，图形标签约束在节点内

#### Scenario: 远景保留有空间的正文
- **WHEN** 20% 缩放下的多行卡片可容纳补偿字号下的标题与正文
- **THEN** 两者均在原有卡片内显示，导出内容与近景一致
