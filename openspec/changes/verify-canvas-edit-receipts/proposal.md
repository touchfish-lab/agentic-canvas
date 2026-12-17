## Why
#358 的多轮编辑记录里，回复会把模型计划、稍后删除的临时边或未写入的正文当成已完成操作。
## What Changes
对真实模型编辑轮次，以原画布、本轮成功工具的事务和最终文档核对实际变化。对可判定的缺口给模型一次补做机会。明确区分未完成、需要澄清及已提交结果。
## Capabilities
### Modified Capabilities
- agent-runtime: 画布变更与完成回复的一致性。
## Impact
ProviderRuntime、组装层与验证测试。不修改共享协议、工具执行权限或画布布局。
