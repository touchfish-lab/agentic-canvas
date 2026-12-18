## MODIFIED Requirements

### Requirement: 离线纯规则画布结构体检
规则引擎 `inspectCanvasDocument` 必须（MUST）仅依赖 `CanvasDocument` 与几何纯函数即可在本地离线运行，能够检测孤立节点（`isolated-node`）、重复内容（`duplicate-content`）、层级与流向混乱（`hierarchy-disorder`）、重叠遮挡（`overlapping-elements`）与空白图形（`unnamed-shape`），全部五项规则必须（MUST）严格隔离 `sceneId` 不为空的受控模板子元素与场景内部连线，确保 `comparison-table` 多列同值单元格、`editorial-poster` 背景图叠加与模板卡片零误报；检出 `hierarchy-disorder` 时返回 `elementIds` 包含涉及的自由节点 ID 与异常连线 ID。

规则引擎 `inspectCanvasDocument` MUST 仅依赖画布文档与几何纯函数离线运行，检测孤立节点、重复内容、真实层级/流向异常、实际重叠遮挡与空白图形。合法业务返工/重试回边以及模板容器内的背景包含关系 MUST NOT 被报告为异常。自由节点组成至少两列的连续紧凑单元格，或形成多行列中心对齐且存在同列依赖的完整表格时，表头和单元格未连线 MUST NOT 单独构成孤立节点告警。普通自由节点仍按原规则检测，且实际穿卡/非容器重叠 MUST 继续告警。

#### Scenario: 合法申诉或重试回边不触发层级告警
- **WHEN** 主流程包含有明确返工、申诉或重试语义且回到既有节点的业务边
- **THEN** 体检不报告该边为 hierarchy-disorder

#### Scenario: 检出孤立节点、重叠、重复内容、流向混乱与空白图形
- **WHEN** 画布中同时存在未连线图形、明显重叠的自由节点、重复文本节点、逆向连线以及空白图形
- **THEN** `inspectCanvasDocument` 返回对应诊断，携带准确元素 ID 与推荐工具名，且评分低于 100

#### Scenario: 对受控场景内部元素零误报
- **WHEN** 画布包含由 `create_scene` 创建的海报叠加背景或具有重复状态单元格的对比表
- **THEN** 场景内部子元素不产生重叠、孤立、重复内容或层级误报警示

#### Scenario: 普通逆序边仍然告警
- **WHEN** 主轴方向明确，某条普通边逆向且不具有业务回边语义
- **THEN** 体检仍报告 hierarchy-disorder 并定位相关节点与连线

#### Scenario: 自由表格网格不触发孤立节点告警
- **WHEN** 多个尺寸一致的自由图形按行列对齐构成表格且无连线
- **THEN** 表头和单元格不被判定为孤立节点

#### Scenario: 实际穿卡仍告警
- **WHEN** 连线几何路径穿过流程节点，或两个非包含的自由节点明显重叠
- **THEN** 体检以 overlapping-elements 返回异常节点或穿卡连线与受遮挡节点 ID，按实际路由判断，不以端点直线代替

#### Scenario: 穿卡可解释并可修复
- **WHEN** 多条连线穿过非端点卡片
- **THEN** 逐一列出连线、端点和卡片，定位包含连线，整理只传入相关节点

#### Scenario: 文案不能单独决定布局角色
- **WHEN** 普通卡片带有参考资料前缀，或判断分支只有否定文案而无正向出口
- **THEN** 不单凭文字绕过孤立和逆向检查
