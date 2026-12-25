## ADDED Requirements

### Requirement: 无头 AI 评测框架须支持真实在线模型与结构化语义裁判证据

无头评测框架（`evals/`）在连接真实在线大模型（`openai-compatible` / `anthropic`）与开启 `--judge` 时 MUST 保持代理请求可达、上下文压测窗口有效且语义裁判具备真实画布与工具事实证据，同时不得（MUST NOT）削弱离线 Mock 门禁与质量下限。

#### Scenario: 无头 Node 评测解析相对 `/api/*` 请求并在退出时恢复 `fetch`

- **WHEN** `evals/cli.ts` 通过本地临时代理运行真实在线 provider 评测，期间内置工具发起 `/api/web-search` 等相对路径请求
- **THEN** 请求被透明重写至本地代理 origin 执行，不抛出 `Failed to parse URL` 错误
- **AND** 评测结束或异常退出后 `globalThis.fetch` 恢复为原实现

#### Scenario: 真实模型运行小窗口上下文裁剪与历史压缩压测用例

- **WHEN** 真实在线 provider 运行配置了 `contextWindowOverride` 的大画布检索（`w4-01`）或长历史压缩（`w4-03`）用例
- **THEN** 评测运行器基于真实系统提示与内置工具 Schema 固定开销计算最小可行窗口下限，避免第 0 步因固定开销超限报错
- **AND** 50 节点画布仍触发上下文裁剪（目标节点不直接出现在初始上下文中），8 轮历史对话仍触发压缩摘要；Mock provider 保持原 `contextWindowOverride` 不变

#### Scenario: G4 语义裁判基于元素 ID 与名称对照表及画布变更证据评审

- **WHEN** 开启 `--judge` 对评测结果执行 G4 语义打分，且最终回复采用隐藏内部 ID 的改动回执文案
- **THEN** 评分器将初始/终态元素 ID 与名称对照、连线拓扑、实际工具调用及增删改摘要一并提供给裁判，防止因 ID 隐藏产生误判

#### Scenario: 安全边界预期拒绝用例与自然语言回复实体校验

- **WHEN** `w5-02`（重复连线）或 `w5-03`（单节点整理）触发预期校验拒绝并由模型平稳告知用户，或真实模型在只读问答（`w2-04`、`w2-07`、`w4-01`、`w6-01`）中以自然中文提及目标节点名称
- **THEN** 仅显式声明在 `allowedUnresolvedToolErrors` 白名单中的预期拒绝错误不计为未自纠失败，其余用例与工具仍严格报错；实体名称断言兼容自然中文表述而不绑定 Mock 固定模板前缀
