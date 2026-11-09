## 1. 场景路由

- [x] 1.1 纯函数 `guardSceneRouting` + 四类模板识别
- [x] 1.2 AgentHarness `guardToolCall` 接入，拒绝不执行工具
- [x] 1.3 单测：时间线/横评/海报/结构图/小范围补充

## 2. 场景编辑

- [x] 2.1 SceneEditor 通用字段 + timeline/comparison/mindmap/poster 表单
- [x] 2.2 `reflow_scene` 可选 spec，一条事务更新 + 重排
- [x] 2.3 检查器“编辑/重排”入口与保存错误提示
- [x] 2.4 单测：编辑保存、空标题拒绝

## 3. 检索

- [x] 3.1 `search_elements` 只读工具与工具注册
- [x] 3.2 文本/scene spec/image alt/connector 标签匹配
- [x] 3.3 单测：命中、AND、空结果、非法 limit

## 4. 自动整理

- [x] 4.1 `arrange_elements` grid/row/column
- [x] 4.2 安全区、间距、dryRun、事务/撤销
- [x] 4.3 单测：不重叠、行对齐、非法 ID

## 5. 文档/验证

- [x] 5.1 `docs/AGENT-ARCHITECTURE.md`
- [x] 5.2 lint / typecheck / test / format / build
- [x] 5.3 openspec validate
