## ADDED Requirements

### Requirement: 无效工具参数的有界恢复
Harness MUST 将工具调用失败结果配对返回给 Runtime，并在重复或密集的 `invalid_params` 失败耗尽单轮纠错预算时停止当前回合。成功工具调用 MUST 清除连续失败状态。停止事件 MUST 保留可读原因，UI MUST 能区分工具失败与静默成功。

#### Scenario: 连续相同参数错误停止循环
- **WHEN** Runtime 连续提交相同工具及相同 `invalid_params` 错误
- **THEN** Harness 在配置阈值处停止并发出 guard 事件，不再 resume 后续模型 step

#### Scenario: 参数自纠成功后恢复预算
- **WHEN** 工具参数先失败，随后 Runtime 修正参数并成功执行
- **THEN** Harness 清除此前错误计数，后续独立参数错误从新预算开始

#### Scenario: 可恢复错误不丢失工具结果
- **WHEN** 工具执行返回失败结果
- **THEN** 失败结果仍与原 callId 配对回传，执行轨迹含错误类别和可读消息

#### Scenario: 重复导图超限
- **WHEN** 同轮对相同 mindmap 分支再次收到 /branches 参数错误
- **THEN** 第二次失败即停止，保留错误建议，不再提交第三次

#### Scenario: 同批连线引用
- **WHEN** 非分层布局连线引用尚未声明的节点
- **THEN** 整批拒绝，给出先声明端点的提示，既不写入画布也不绑定临时 ID
