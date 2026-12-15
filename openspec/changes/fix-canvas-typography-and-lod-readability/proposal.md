## Why
#321  修复节点字面量 \n 渲染、优化中文避孤字断行与菱形内接盒排版，并放宽中低缩放 LOD 正文与边标签可见性
## What Changes
工具和历史渲染共用断行规则，LOD 只影响显示。尺寸按字宽估算，浏览器字体略有差异。
## Capabilities
### New Capabilities
- workbench-typography:  修复节点字面量 \n 渲染、优化中文避孤字断行与菱形内接盒排版，并放宽中低缩放 LOD 正文与边标签可见性
## Impact


- 要新增或修改的文件 / 模块 / 接口：
  - `src/tools/builtin/create-elements.ts`、`src/tools/builtin/update-elements.ts`：入参文本清洗工具函数，将工具参数中误转义的字面 `\\n` 规范化为真实换行符 `\n`（保留显式代码块/反斜杠转义语义边界）；
  - `src/canvas/renderer/lod.ts`：调整三级语义缩放阈值（例如 `LOD_FAR_SCALE` 下调至 `0.20`~`0.22`，`LOD_NEAR_SCALE` 下调至 `0.48`~`0.52`），优化 `mid` 档多行摘要保留行数与字数上限，避免 25%–55% 全览图大面积变空白/省略号；
  - `src/canvas/renderer/ElementView.tsx`、`src/canvas/renderer/CanvasView.tsx`：
    - 渲染层兜底规范化历史文档中已存的字面 `\\n`；
    - 在 `mid`（及 `25%` 以上全览缩放）保留带条件的连线标签（如「是/否」「通过/驳回」等短标签）可见；
    - 节点创建/更新时按真实折行后文本高度自动撑开卡片最小高度，避免常规 3~4 行卡片在默认缩放下被 `...` 硬裁；
    - 菱形 `diamond` 文本布局区域按几何内接安全盒（约 `0.56 * width × 0.56 * height`）折行并在创建/测算阶段自动补偿菱形外框尺寸与宽高比，防止文字冲出尖角或被拉成极扁菱形；
  - `src/canvas/layout/typography.ts`、`src/canvas/layout/measure.ts`：增强中英混排断行算法——中文标点避头尾、抑制末行单字/孤符（`槛`、`话`、`层)`、`⊕`、`d_k]`）通过微调折行点或允许节点宽度小幅弹性放宽（8~20px）平衡各行长度、保护英文标识符与短公式 token 不被腰斩；
  - 对应单元与渲染测试：`src/canvas/renderer/__tests__/`、`src/canvas/layout/__tests__/`、`src/tools/__tests__/`。
- 明确不做（non-goals）：
  - 不改动 `src/shared/` 公共类型定义；
  - 不修改深色/浅色主题调色板（另见审美与色板专项 issue）；
  - 不修改多轮增量碰撞推挤逻辑（另见容器层级与防碰撞专项 issue）。

