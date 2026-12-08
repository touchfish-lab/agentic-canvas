## MODIFIED Requirements

### Requirement: 独立 SVG 与 PNG 导出的 XHTML 命名空间完整性及复现快照导出

画布导出工具在序列化含 `<foreignObject>` 文本标签的 SVG 时，必须（MUST）为内部 HTML 根节点补齐 `http://www.w3.org/1999/xhtml` 命名空间，确保导出的独立 `.svg` 与经浏览器图像解码渲染的 `.png` 位图保留可见文本；同时工作台必须（MUST）支持导出包含当前画布文档、归因事务历史、选中态与会话事件的脱敏故障复现包（`.repro.json`）供自动化回归测试直接加载；该入口必须（MUST）位于导出菜单底部默认收起的「开发者」分组内（命令面板条目带「开发者」标识），不得（MUST NOT）出现在默认展开的导出菜单中。

#### Scenario: 真机导出独立 SVG 与高清 PNG 位图

- **WHEN** 画布包含带文本的图形或自由文本元素并触发导出 SVG 或导出 PNG
- **THEN** 导出的 SVG 字符串在 `<foreignObject>` 内携带 XHTML `xmlns` 属性，且真实浏览器中导出的 PNG 具有合法 PNG 文件签名

#### Scenario: 导出并回放故障复现快照

- **WHEN** 用户在导出菜单展开「开发者」分组后触发导出故障复现包并将其放入回归快照目录
- **THEN** 导出的 JSON 包含合法文档与事务流且不含任何服务端密钥，自动化回归套件可无损加载并验证渲染通过
