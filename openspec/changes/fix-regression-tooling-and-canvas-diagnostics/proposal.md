## Why

真实模型回归暴露出三类可复现问题：工具参数错误导致高成本的无效自纠循环；体检把合法状态回环、容器背景和表格布局报告为结构错误；mindmap 超过节点预算时连续失败，阻断后续删减工作。

## What Changes

- 为模型工具调用增加明确的失败类别反馈与有界错误恢复，避免相同无效请求反复消耗执行轮次，并保留可恢复的用户提示。
- 改进画布规则引擎对业务回边、容器包含关系和无连线表格式布局的识别，同时继续报告真实逆序边与卡片穿插。
- 在 mindmap 创建前暴露节点预算，超限时提供确定、可执行的降级提示，避免相同超限输入重试；统一工具描述、验证与布局支持范围。

## Capabilities

### Modified Capabilities

- canvas-rule-engine: 体检规则识别业务回环、容器背景与表格式布局
- scene-layout: mindmap 节点预算与超限反馈
- agent-harness: 工具失败分类与有限恢复

## Impact

涉及 `src/agent/harness`、`src/tools/insights`、`src/canvas/layout`、关联工具描述和测试。不得修改 `src/shared/` 公共类型；工具失败和降级反馈使用现有协议字段。
