# Canvas Layout:任务清单

## 1. SceneSpec 与布局引擎

- [x] 1.1 (B/A) `ProductMindmapSpec` 与校验
- [x] 1.2 (A) 文本近似测量与换行
- [x] 1.3 (A) product-mindmap 标题/树/参数卡/结论布局
- [x] 1.4 (A) 边界、ID、引用、重叠校验

## 2. create_scene 工具

- [x] 2.1 (C) 工具 schema 与 handler
- [x] 2.2 (C) 一条事务写入 + dryRun
- [x] 2.3 (C) 与已有元素重叠拒绝
- [x] 2.4 (C) 注册到 builtin registry

## 3. Agent 接入

- [x] 3.1 (B) system prompt 引导 product-mindmap 使用 create_scene
- [x] 3.2 (B) 内容字段语义约束（intro/specs/suitableFor）
- [x] 3.3 (B) 不在工具输入中暴露坐标
- [x] 3.4 (A/B) 拒绝整屏“待确认”占位参数

## 4. ImageElement / poster

- [x] 4.1 (A) ImageElement 数据模型、store 校验与 SVG 渲染
- [x] 4.2 (A) product-poster: 大图 + 价格 + 卖点 chips + 参数卡
- [x] 4.3 (C) create_scene poster schema 与一条事务写入
- [x] 4.4 (B) poster 图片 URL 安全校验与占位回退

## 5. Comparison table

- [x] 5.1 (A) comparison-table 列宽/行高/表头/斑马纹布局
- [x] 5.2 (C) create_scene comparison schema 与一条事务写入
- [x] 5.3 (B) prompt 引导多产品横评使用 comparison-table

## 6. Timeline

- [x] 6.1 (A) timeline 事件高度/时间轴线/卡片边界布局
- [x] 6.2 (C) create_scene timeline schema 与一条事务写入
- [x] 6.3 (B) prompt 将历史/赛事/人物历程路由到 timeline

## 7. Scene persistence / reflow

- [x] 7.1 (A) SceneElement + 子元素 sceneId 持久化
- [x] 7.2 (C) create_scene 同一事务写入 scene 元数据
- [x] 7.3 (C) reflow_scene 按 spec 重排并替换子元素
- [x] 7.4 (A) update_elements 支持 scene.spec/title + UI 重排按钮
- [x] 7.5 (B) prompt 引导 reflow 而不是逐个改子元素

## 8. 验收

- [x] 8.1 (A) 布局 fixture / 8 分支压力测试
- [x] 8.2 (C) 工具 dryRun / 事务 / 重叠测试
- [x] 8.3 (A/B/C) lint / format / typecheck / test / build
