## Why
#328  打破生成图表同质化方框模板感：补齐赛程晋级树/横向时间轴/对齐泳道布局原语，收敛默认主题高饱和撞色与低对比度
## What Changes
复用图元布局与现有工具入口。按图表语义计算坐标，文字对比校正不改用户保存的主题。
## Capabilities
### New Capabilities
- workbench-domain-layout:  打破生成图表同质化方框模板感：补齐赛程晋级树/横向时间轴/对齐泳道布局原语，收敛默认主题高饱和撞色与低对比度
## Impact


- 要新增或修改的文件 / 模块 / 接口：
  - `src/canvas/layout/`（新增或增强 `bracket.ts` / `timeline.ts` / `swimlane` 辅助布局，衔接 `src/tools/builtin/create-scene.ts`、`create-elements-layout.ts`、`src/agent/skills/catalog.ts`）：
    - **晋级对阵树（Bracket）布局能力**：支持分轮次从左向右（或双侧向中收敛）自动计算八强 → 四强 → 决赛的垂直居中配对坐标与正交折线晋级连线，确保时间/赛制副标与底注严格落在画布边界内不溢出；
    - **横向里程碑路线图强化**：当用户请求路线图 / Roadmap / 排期时间线时，优先使用横向时间主轴 + 节点卡片 + 上下对齐交付物/风险批注，避免退化成普通竖向流程图；
    - **矩阵式列锁泳道布局**：横向泳道头 + 顶部逐列对齐的阶段列头（不再是挤成一行的孤立文本），同一列跨三层共享列中心 X 与统一安全列宽，列间保留稳定呼吸间距。
  - `src/canvas/renderer/theme.ts`、`src/canvas/layout/inferStyle.ts`、`src/canvas/renderer/ElementView.tsx`、`src/agent/context/system-prompt.ts`：
    - **默认主题克制语义色板护栏**：定义与默认温润纸白画布和谐匹配的 5 组语义阶梯色（中性卡片 / 主重点强调 / 次强调 / 风险警示 / 成功推荐），重点标记优先采用“柔和浅底 + 醒目深色左竖条/边框 + 精致小徽章”或克制饱和度填充，避免大面积高饱和电光蓝紫块或巨型纯黑块破坏页面平衡；
    - **最低对比度护栏**：在渲染或样式归一阶段检测文字色与节点填充色对比度，若低于 WCAG AA（`4.5:1` 正文 / `3:1` 大号标题）则自动微调文字深浅色，彻底杜绝场景 04 `idle` 节点“灰底浅字看不清”；
    - **路径高亮联动规则**：系统提示词与辅助样式逻辑明确约定：当用户要求“高亮某条推荐路径 / 关键链路”时，同步对路径上的节点与相连 `connector` 统一施加高亮描边色与加粗线宽（如 `strokeWidth: 2.5`），形成连贯视觉流。
  - 对应单测：`src/canvas/layout/__tests__/`、`src/canvas/renderer/__tests__/`、`src/tools/__tests__/`。
- 明确不做（non-goals）：
  - 不改动 8 套主题切换器本身（保持默认主题下的视觉质感为本任务核心）；
  - 不改动 `src/shared/` 公共类型；
  - 不引入第三方整套绘图库（坚持核心布局自研）。

