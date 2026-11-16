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

## 5. 全幅编辑海报

- [x] 5.1 editorial-poster 类型/校验/布局
- [x] 5.2 全幅照片 + 遮罩 + 大字标题 + 要点/数据/落款
- [x] 5.3 web_search 正文图片多图提取与排序
- [x] 5.4 无照片时深色氛围底，不出现占位卡
- [x] 5.5 远程图片同源代理 / SSRF / 大小限制
- [x] 5.6 照片海报优先真实主图; 无图时生成标注草稿, 不伪造来源
- [x] 5.7 标题 72px 字体栈/动态两行 + 深色投影

## 6. Art Direction / Research Brief

- [x] 6.1 research_brief 四类 query + mood/artDirection
- [x] 6.2 editorial-poster artDirection 类型/校验/布局
- [x] 6.3 SceneEditor 可视化调整配色/字体/图片调色

## 7. 构图与标题质感

- [x] 7.1 left/center/right/split/bottom 构图
- [x] 7.2 solid/gold/silver 标题填充
- [x] 7.3 中文字体 ZCOOL/Noto Serif SC 打包与六套 typography 校验
- [x] 7.4 style 枚举在 store 写入边界校验
- [x] 7.5 无图背景改为网格/描边环/角标
- [x] 7.6 文案自动推断 sports/cinematic/tech/music/documentary
- [x] 7.7 场景子元素删除保护 / 空场景启动自愈
- [x] 7.8 reflow 继承原 artDirection

## 8. 文档/验证

- [x] 8.1 `docs/AGENT-ARCHITECTURE.md`
- [x] 8.2 lint / typecheck / test / format / build
- [x] 8.3 openspec validate

- [x] 7.9 浅色工作区默认 / 深色主题可选
- [x] 7.10 timeline 可选背景图 + 浅色遮罩
