# semantic-flow-generation Specification

## Purpose
TBD - created by archiving change semantic-flow-generation. Update Purpose after archive.

## Requirements

### Requirement: 语义流程生成
系统 SHALL 支持仅按节点角色、文字和有向关系生成分层流程图。
#### Scenario: 判断分支
- **WHEN** 模型指定分层布局并给出判断节点和标注的边
- **THEN** 判断默认为菱形，边保留标签，显式样式优先
#### Scenario: 显式样式优先
- **WHEN** 带 flowRole 的节点同时给出 style 字段，或流程连线显式设置 `arrowEnd: false`
- **THEN** 显式字段覆盖角色默认外观，未给出的字段仍取角色默认值
#### Scenario: 增量预览
- **WHEN** 无坐标节点随参数流逐个闭合
- **THEN** 先显示完整节点，两端就绪后显示边，空画布默认布局的最终预览与提交几何一致
#### Scenario: 预览边界
- **WHEN** 新节点或新关系在流式中途到达，或画布已有内容
- **THEN** 中间帧允许整体重新排版；预览按空画布计算不读取存量画布，最终位置以提交时的避让结果为准
#### Scenario: 布局失败
- **WHEN** 分层布局对当前草稿报告问题（提交会被拒绝）
- **THEN** 预览回退为原始条目，不展示提交会拒绝的布局几何
#### Scenario: 离线箭头链
- **WHEN** 离线输入流程图：下单→付款→发货
- **THEN** 三步按原文和方向连接，示例流程仍保持原行为
