## Why
#324  修复多选排版（MultiLayoutPopover）受标题牵引撑爆视口、拍平多维结构、弹窗遮挡不收起及撤销后归属统计失真
## What Changes
先区分标题和主体再排版。Shift 连续操作维持菜单，撤销需恢复原归属。
## Capabilities
### New Capabilities
- workbench-selection-layout:  修复多选排版（MultiLayoutPopover）受标题牵引撑爆视口、拍平多维结构、弹窗遮挡不收起及撤销后归属统计失真
## Impact


- 要新增或修改的文件 / 模块 / 接口：
  - `src/app/ui/layoutHelpers.ts`：
    - 优化 `computeSizeMatchUpdates`：自动识别并排除全选中的独立标题/副标题文本（如顶部/底部宽 `text` 元素或面积远超常规卡片中位数 `> 2.5×` 的包围型容器底框），采用常规节点群体的 75 分位或剔除离群值后的最大宽高，防止标题条把所有便签撑爆；
    - 优化 `computeTidyArrangeUpdates`（`tidy-row` / `tidy-column` / `tidy-grid`）：自动跳过独立顶栏标题文本与底框容器（保持标题稳居整理后网格正上方并居中对齐），避免把标题混进便签格子；
    - 保留显式仅选中 2~3 个同类文本节点时仍可互相统一宽高的能力；
  - `src/app/ui/MultiLayoutPopover.tsx`、`src/app/ui/SelectionToolbar.tsx`、`src/app/App.tsx`：
    - 弹窗头部计数统一说明（如选中含连线时展示 `31 个可排版节点（共选 59 项，含 28 条连线）`）；
    - 当选区同时包含有向连线且节点数较多（如跨 ≥ 2 层的连通图）时，在一维拍平类按钮旁增加轻量提示或引导使用按连线流向排版（衔接 #295）；
    - 点击任一对齐/分布/整理按钮后，自动收起弹窗（或支持按住 Shift 连续微调不收起），避免弹窗死盖住画布导致看不到排版效果；
    - 执行 `dist-x` / `dist-y` / `tidy-*` 后若选区包围盒超出当前可视视口，自动平滑 `fit` 或平移居中到整理结果；
  - `src/app/useCanvasUndo.ts`、`src/canvas/attribution.ts`：排查并修复撤销本地用户批量更新事务后元素最后有效归属（`me` vs `ai`）未正确回退的 Bug；
  - 对应单测：`src/app/ui/__tests__/`、`src/app/__tests__/`、`src/canvas/__tests__/attribution.test.ts`。
- 明确不做（non-goals）：
  - 不重复实现 #295 已规划的「按连线流向分层排版（`tidy-flow`）」算法本体（仅做好界面与交互衔接）；
  - 不改动 `src/shared/` 公共类型。

