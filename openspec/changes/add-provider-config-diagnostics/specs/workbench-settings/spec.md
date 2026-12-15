## ADDED Requirements

### Requirement: 服务商接口地址可检测并一键纠正

设置页的接口地址在合法时不得（MUST NOT）出现提示。合法地址包括空输入、各预设默认地址，以及 `http://localhost`。地址以 `/chat/completions`、`/completions`、`/responses`、`/messages`、`/embeddings` 或 `/models` 结尾时，必须（MUST）提示「应填写到版本前缀为止」，并给出去掉该端点后的地址。地址含查询参数、片段、账号密码或首尾空白时，必须（MUST）分别给出对应提示和纠正后的地址。协议不是 http 或 https、或地址无法解析时，必须（MUST）给出原因，且不得（MUST NOT）显示纠正按钮。

提示必须（MUST）使用 `role="status"`。点击「一键纠正」必须（MUST）只把建议地址写回输入框。提示不得（MUST NOT）阻止保存。

#### Scenario: 把完整对话端点纠正到版本前缀

- **WHEN** 用户在接口地址填入 `https://api.example.com/v1/chat/completions` 并点击「一键纠正」
- **THEN** 输入框变为 `https://api.example.com/v1`，提示消失，保存按钮仍可使用

#### Scenario: 不支持的协议只提示不纠正

- **WHEN** 用户填入 `ftp://files.example.com/v1`
- **THEN** 提示只支持 http 或 https，且没有「一键纠正」

### Requirement: 已保存服务商档案可单独测速

每个已保存档案必须（MUST）提供「测速」按钮。测速成功时必须（MUST）显示延迟毫秒数；失败时必须（MUST）显示简要原因。测速进行中该按钮必须（MUST）禁用。测速结果不得（MUST NOT）改写当前正在编辑的接口地址、模型或表单上的连接测试结果。测速必须（MUST）复用现有连通性检测，并使用该档案自己的地址与模型。

#### Scenario: 已保存档案测速与当前草稿隔离

- **WHEN** 用户修改接口地址，添加另一模型并将其设为默认模型，尚未保存就对原档案点击「测速」
- **THEN** 请求使用原档案的地址与模型。无论成功显示延迟还是失败显示原因，表单均保留草稿地址与新选定的默认模型

#### Scenario: 并行测速与保存

- **WHEN** 档案 A 仍在测速时测试 B，随后保存 A 的新配置
- **THEN** 两个请求必须（MUST）互不阻塞，旧结果不得（MUST NOT）出现在新配置上。
