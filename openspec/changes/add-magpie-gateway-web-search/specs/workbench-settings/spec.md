## ADDED Requirements

### Requirement: 设置面板支持配置与复用 Magpie 网关搜索
工作台「设置 → 搜索」SHALL 提供「Magpie 网关」引擎选项（支持自定义网关地址、可选 API Key、连通性测试与保存），「设置 → 模型」SHALL 为命中 Magpie 网关的自定义服务商显示联网搜索复用勾选项；启用复用且搜索模式为自动时，服务端 SHALL 优先通过该同源 Magpie 网关执行检索。

#### Scenario: 搜索设置显式启用 Magpie 网关
- **WHEN** 用户在「设置 → 搜索」选择「Magpie 网关」并点击测试与保存
- **THEN** 前端提交 `engine: 'magpie'`，服务端可在本机免密或携带同源/自定义网关密钥完成探测并持久化配置

#### Scenario: 模型设置勾选 Magpie 网关搜索复用
- **WHEN** 活跃模型档位为路径含 `/mcp/magpie` 或本机端口 `3425` 的自定义服务商且开启 `reuseForSearch`
- **THEN** 模型设置页展示搜索复用勾选项，搜索视图反映复用状态，且 `auto` 检索优先尝试该 Magpie 网关；若关闭 `reuseForSearch` 或仅档位名称含 `magpie` 而 URL 不匹配，则不启用自动复用也不发送模型密钥
