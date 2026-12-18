## ADDED Requirements

### Requirement: 无效工具参数的有界恢复
Harness MUST 将工具调用失败结果配对返回给 Runtime，并在重复或密集的 `invalid_params` 失败耗尽单轮纠错预算时停止当前回合。成功写入 MUST 重置参数错误预算，成功读取 MUST NOT 重置预算或重复导图记录。停止事件 MUST 保留可读原因，UI MUST 能区分工具失败与静默成功。

#### Scenario: 连续相同参数错误停止循环
- **WHEN** Runtime 连续提交相同工具及相同 `invalid_params` 错误
- **THEN** Harness 在配置阈值处停止并发出 guard 事件，回传当前 callId 的结果并持久化停止原因，不发起后续模型 step

#### Scenario: 参数自纠成功后恢复预算
- **WHEN** 工具参数先失败，随后 Runtime 修正参数并成功写入
- **THEN** Harness 清除此前错误计数，后续独立参数错误从新预算开始

#### Scenario: 可恢复错误不丢失工具结果
- **WHEN** 工具执行返回失败结果
- **THEN** 失败结果仍与原 callId 配对回传，执行轨迹含错误类别和可读消息

#### Scenario: 重复导图超限
- **WHEN** 同轮对相同 mindmap 分支再次收到指向超限节点的 /branches/... 参数错误
- **THEN** 第二次失败即停止，保留错误建议，不再提交第三次

#### Scenario: 同批连线引用
- **WHEN** 任一布局连线出现在同批端点之前
- **THEN** 先收集整批定义再解析引用。端点存在时允许提交，缺失时整批拒绝，不写入画布或绑定临时 ID

#### Scenario: 数组长度错误和停止回执
- **WHEN** 相同导图一级或嵌套数组长度再次无效，即使中间存在只读查询
- **THEN** 第二次失败即停止。停止和审批终态重合时同一调用只回传一次
