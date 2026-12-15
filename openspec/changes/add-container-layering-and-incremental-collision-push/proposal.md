## Why
#322  引入容器底框自动置底（Z-index）与多轮增量改图防碰撞推挤，消除分区掩埋便签与二轮追问撞车
## What Changes
根据几何包含判断底框，推移作为原事务的一部分。按障碍物计算外侧折线，密图需控制路径搜索成本。
## Capabilities
### New Capabilities
- workbench-routing:  引入容器底框自动置底（Z-index）与多轮增量改图防碰撞推挤，消除分区掩埋便签与二轮追问撞车
## Impact


- 要新增或修改的文件 / 模块 / 接口：
  - `src/canvas/renderer/CanvasView.tsx`、`src/canvas/renderer/ElementView.tsx`：
    - 渲染排序中自动识别「容器/分区底框」（几何包围 ≥ 2 个其他非连线图形且面积比超过阈值，或带显式分组/容器语义特征的大矩形），强制将其渲染在被包围子元素之下（底层 layer）；
    - 对此类容器底框强制采用低不透明度/半透明填充护栏，并将其内置标题锚定在顶部安全区（`paddingTop` + 顶部对齐），不再垂直居中压在子卡片正中；
  - `src/tools/builtin/create-elements.ts`、`src/tools/builtin/create-elements-layout.ts`、`src/tools/builtin/update-elements.ts`、`src/tools/builtin/arrange-elements.ts`：
    - 在增量创建/扩容/移动节点提交事务前执行几何碰撞检测与定向推挤（Collision Push）：当新元素或扩容后的元素与既有非容器同层节点发生包围盒重叠时，按主扩展方向（X 右推或 Y 下推）级联平移受阻的下游列/行及强关联侧边附属节点（如仅由某主干节点引出的单侧处置卡），保持 ≥ `24px` 最小安全间隙；
    - 禁止更新节点坐标落入顶部主标题/副标题横幅包围盒区域；
  - `src/canvas/renderer/connectorPath.ts`：
    - 检测到直线/折线连线穿越第三方中间节点包围盒时，自动切换为外侧绕行折线路径（orthogonal/detour routing）避开中间节点；
    - 同一对节点间存在两条双向或平行连线（如 `写入` / `读出`）时自动按法线方向对称分道偏移（如 `±14px`），避免双线重合和标签叠死；
    - 边标签渲染时自动计算可用线段净宽，必要时微调避让锚点或以带白底药丸胶囊置于拐点/空白段，避免被邻近节点裁成 `...mmit / app...`；
  - 对应单测与集成测试：`src/canvas/renderer/__tests__/`、`src/tools/__tests__/`。
- 明确不做（non-goals）：
  - 除非确需新增持久化字段，否则**不改动 `src/shared/`**（优先通过几何包含关系 + 渲染分层排序与元素顺序调整实现容器置底；若未来确需扩展 `shared/element.ts` 的 `zIndex`，须按 `AGENTS.md` 另走三人同意小 PR）；
  - 不重写完整第三方图布局库（遵守课题硬约束：核心画布逻辑自研）。

