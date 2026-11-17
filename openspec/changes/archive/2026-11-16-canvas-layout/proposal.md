# Proposal

## Why

当前 Agent 直接输出画布元素的绝对坐标，产品介绍图容易出现：标题与内容脱节、节点大小不均、参数卡大段空白、连线交叉，以及介绍内容混成参数清单。根因是内容、布局和视觉全部由模型自由发挥。

本 change 增加确定性布局层：模型只提供结构化内容，本地布局引擎负责节点位置、尺寸、参数卡和连线。

## What Changes

- 新增 `SceneSpec` / `product-mindmap` 结构化场景 schema；
- 新增纯布局引擎：标题区、结构树、参数卡、结论胶囊；
- 新增布局校验：边界、ID 唯一、connector 引用、节点不重叠；
- 新增 `create_scene` 工具：一条事务写入，dryRun 只出计划；
- 新增 `ImageElement` 与 `product-poster`：真实产品图主视觉、价格 badge、卖点 chips；
- 新增 `comparison-table`：多产品横评自动铺满画布；
- 新增 `timeline`：历史/赛事/人物/产品历程的时间轴卡片；
- 场景持久化：隐藏 scene 元素保存 SceneSpec，子元素带 sceneId；
- `reflow_scene`：按持久化 spec 一条事务重新布局，场景不再是一次性元素；
- 场景区域与已有元素重叠时拒绝，不覆盖旧内容；
- system prompt 要求产品介绍/结构拆解使用 `create_scene`，不再手写坐标；
- 修正内容层：`intro` 与 `specs` 分离，`suitableFor` 不再塞“参数速览”；
- 禁止把参数卡填成整屏“待确认/未知/暂无”，无资料时要求先获取来源或减少内容。

## Capabilities

### New Capabilities

- `scene-layout`：结构化场景与确定性布局。
- `canvas-images`：图片元素渲染与海报主图。
- `comparison-table`：多列多行横评表格布局。
- `timeline`：时间轴卡片与右侧亮点/参数。
- `scene-persistence`：场景 spec、sceneId、重排事务。

### Modified Capabilities

- `canvas-tools`：新增 `create_scene` 工具及 dry-run/事务契约。

## Impact

- 代码：`src/canvas/layout/`、`src/tools/builtin/create-scene.ts`、`src/tools/builtin/index.ts`、`src/agent/context/render.ts`。
- 接口：不改变 `CanvasElement` / store 形状；新工具输入是结构化 SceneSpec。
- 测试：布局 fixture、边界/重叠、工具事务、prompt 指引。
- 非目标：海报、自由绘制、图片、障碍物 A*。
