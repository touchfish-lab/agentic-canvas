# 设计

## 场景路由门禁

`guardSceneRouting(call, userInput)` 是纯函数：

- 仅拦 `create_elements`；
- 从本轮用户输入识别 timeline / comparison-table / product-poster / product-mindmap；
- 一次创建元素数 ≥ 8 时拒绝，返回 `invalid_params` 与推荐模板；
- 小范围补充（<8）继续允许。

门禁在 `AgentHarness` 调用 `executeTool` 之前执行，不写 store，不伪造成功。

## 场景编辑

`SceneEditor` 读取 `SceneElement.spec`，按模板渲染表单：

- timeline：事件、亮点；
- comparison-table：列、行；
- mindmap/poster：分支、参数；
- 通用：标题、副标题、简介、适合人群、结论、备注。

保存时前端先 `validateSceneSpec`，再调用 `reflow_scene(sceneId, spec)`；工具内部再次校验，并在一条事务里更新 scene 元数据 + 替换子元素。

## 检索

`search_elements` 只读，关键词按 AND 匹配：

- text/shape 文本；
- scene title/template/spec；
- image alt；
- connector 标签。

返回真实 ID、摘要与分数；`affectedIds` 用于面板定位，不产生事务。

## 自动整理

`arrange_elements`：

- 入参 `elementIds`、`layout`、可选 `columns/gap`；
- 只改 position；
- 网格/行/列按当前 y/x 排序，限制在 1200×800 安全区；
- 一条事务，可撤销/重做。

## 全幅编辑海报

`editorial-poster` 不做产品卡片：图片以 cover 铺满主视觉区，叠加深色遮罩，标题使用 68px 大字；无图片时使用深色渐变/圆环氛围底，不渲染任何“等待图片”文本。web_search 正文 `<img>` 提取多张照片，按来源标题/尺寸/正文特征排序后返回 up to 6 张。

## 字体与依赖

海报展示字体通过 6 个 `@fontsource/*` 包引入（zcool-qingke-huangyou / noto-sans-sc / noto-serif-sc / bebas-neue / oswald / cinzel），只保留实际用到的字重与 `chinese-simplified` / `latin` 子集，构建后 CSS 约 79 kB（gzip 14.5 kB）。

字体属于展示层依赖：不改 `src/shared/` 契约，也不作为布局测量的确定性输入；缺字体时回退到系统 sans-serif，版式与元素几何不受影响。
