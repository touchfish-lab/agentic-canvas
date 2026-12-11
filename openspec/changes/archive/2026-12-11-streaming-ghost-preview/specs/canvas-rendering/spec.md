## ADDED Requirements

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
