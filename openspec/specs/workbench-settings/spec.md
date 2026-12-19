# workbench-settings Specification

## Purpose
统一工作台的模型、搜索和画布偏好设置，让用户能在已启用的模型之间切换，并在画布缩放、平移和右键操作时保留语义层级与改动反馈。

## Requirements

### Requirement: 工作台设置与模型选择
系统 SHALL 提供模型、搜索、外观、画布、协作和存储子页，模型选择仅列出已启用模型及 Mock 和设置入口。
#### Scenario: 无服务商
- **WHEN** 打开尚未配置服务商的工作台
- **THEN** 可以使用 Mock 并从设置配置服务商，不显示虚构的可用模型
#### Scenario: 选择服务商
- **WHEN** 用户选择另一个档案的启用模型
- **THEN** 切换服务商并使用所选模型

#### Scenario: 服务商已配置

- **WHEN** 用户首次打开已配置服务商的工作台，随后手动选择 Mock 并刷新
- **THEN** 首次必须（MUST）选择可用在线模型，刷新后保留用户明确选择的 Mock。

### Requirement: 工作台画布交互
系统 SHALL 支持光标锚点缩放、平移和右键操作，保留主线语义缩放及改动回执。
#### Scenario: 缩放
- **WHEN** 用户按住 Ctrl 或 Command 滚轮缩放
- **THEN** 画布以指针为中心缩放，元素按缩放等级显示

### Requirement: 服务商模型列表卡片化层级与控件对齐
设置页模型配置区的「模型列表」SHALL 将已启用模型卡片容器展示在手动添加输入框上方，「默认」标签与辅助计数 MUST 满足 `>= 12px` 字号下限，且「从接口获取模型」与「添加」按钮的圆角及右边缘与上方 API Key 控件对齐。

#### Scenario: 查看并管理已启用服务商模型
- **WHEN** 用户打开「设置 → 模型」查看已配置的服务商卡片
- **THEN** 「模型列表」标题右侧展示圆角统一的「从接口获取模型」按钮，下方依次为包含默认徽标（字号 `>= 12px`）的已启用模型卡片区与手动添加输入行，且「添加」按钮与上方「显示」按钮垂直对齐

### Requirement: 设置面板支持配置与复用 Magpie 网关搜索
工作台「设置 → 搜索」SHALL 提供「Magpie 网关」引擎选项（支持自定义网关地址、可选 API Key、连通性测试与保存），「设置 → 模型」SHALL 为命中 Magpie 网关的自定义服务商显示联网搜索复用勾选项；启用复用且搜索模式为自动时，服务端 SHALL 优先通过该同源 Magpie 网关执行检索。

#### Scenario: 搜索设置显式启用 Magpie 网关
- **WHEN** 用户在「设置 → 搜索」选择「Magpie 网关」并点击测试与保存
- **THEN** 前端提交 `engine: 'magpie'`，服务端可在本机免密或携带同源/自定义网关密钥完成探测并持久化配置

#### Scenario: 模型设置勾选 Magpie 网关搜索复用
- **WHEN** 活跃模型档位为路径含 `/mcp/magpie` 或本机端口 `3425` 的自定义服务商且开启 `reuseForSearch`
- **THEN** 模型设置页展示搜索复用勾选项，搜索视图反映复用状态，且 `auto` 检索优先尝试该 Magpie 网关；若关闭 `reuseForSearch` 或仅档位名称含 `magpie` 而 URL 不匹配，则不启用自动复用也不发送模型密钥

### Requirement: 设置面板免密钥搜索引擎选项与多词连通性探测
工作台「设置 → 联网搜索」SHALL 提供 `exa-mcp`（Exa 免费检索）、`baidu`（百度网页）与 `sogou`（搜狗网页）免密钥预设选项，并在 `auto` 模式说明中如实呈现五级自动回退链；服务端 `testWebSearch` SHALL 使用多词查询执行连通性探测，避免单热词缓存掩盖搜索引擎反爬假结果问题。

#### Scenario: 用户在设置面板切换并保存免密钥引擎
- **WHEN** 用户在联网搜索面板选择「Exa 免费检索」或「百度网页」并保存，且未填写 API Key
- **THEN** 服务端接受免密钥配置、落盘保存并在公开视图中返回 `configured: true` 与对应的免密钥 `engine`

#### Scenario: 连通性测试拒绝仅返回反爬假结果的引擎
- **WHEN** 服务端执行 `testWebSearch({ engine: 'bing' })`，而上游对多词探测查询返回完全无关的反爬假页面
- **THEN** `testWebSearch` 返回 `ok: false` 与明确的失败说明，不得误报「搜索连通成功」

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
