# 连接已有元素与规则引擎设计

## 整体结构

```mermaid
flowchart LR
    R["ToolRegistry (唯一执行与试算入口)"] --> CE["connect_elements"]
    R --> IC["inspect_canvas (只读)"]
    CE --> G["src/shared/geometry (锚点与端点计算)"]
    CE --> S["ToolStorePort (单条归因事务)"]
    IC --> RE["src/tools/insights/rule-engine.ts"]
    RE --> G
```

## `connect_elements` 设计要点

- **目标元素约束**：仅允许连接 `text`、`shape`、`image` 三类可见节点；对不存在 ID、自环（`fromId === toId`）、指向 `connector` 或 `scene`、以及同起点/终点/标签的重复连线均返回 `invalid_params` 与精确 JSON Pointer。
- **正交锚点推导**：未显式传入 `fromAnchor` / `toAnchor` 时，复用 `resolveConnectorSide` 根据两端元素中心坐标差计算出口与入口方向（横向距离更大时选左右锚点，纵向距离更大时选上下锚点）；传入 `'top' | 'right' | 'bottom' | 'left' | 'center' | 'auto'` 时完整保留。
- **包围盒投影与事务**：复用 `computeConnectorEndpoints` 计算投影 `position` 与 `size`，默认样式包含 `arrowEnd: true`，单次调用产出一条 `origin: 'agent'` 归因事务；`dryRun` 共享全部结构与语义校验并产出 `PlannedChanges.creates`。

## 规则引擎 `inspectCanvasDocument` 设计要点

- **场景子元素误报隔离**：`editorial-poster` 与带背景图的 `timeline` 天然存在背景图与前景文本层叠，`product-poster` 与 `comparison-table` 天然包含无连线多卡片；检测 `isolated-node`、`overlapping-elements`、`unnamed-shape` 时仅针对自由画布节点（`sceneId === undefined`），排除受控场景内部子元素。
- **五类诊断规则**：
  1. `isolated-node`：自由图形总数不少于 3 且画布存在连线或足够多节点时，未连接任何 `connector` 的自由图形（当存在连线时全部未连线自由图形均标记，无连线时仅在自由图形数量达到 3 时提示）；
  2. `duplicate-content`：同一类型且文本非空的可见节点出现多份完全一致的标签文案；
  3. `hierarchy-disorder`：检测有向连线中的双向直接互连环路，以及当连线存在明显主轴流向（多数连线呈自左向右或自上而下）时坐标方向显著逆向的连线端点对；
  4. `overlapping-elements`：自由可见节点两两包围盒交集面积占较小元素面积比例超过 30%；
  5. `unnamed-shape`：`sceneId === undefined` 且 `text.trim() === ''` 的空白图形。
- **输出结构**：给出 `score`（0 至 100）、分类统计与按严重程度排序的 `findings` 数组，每项附带 `elementIds`、`recommendedTool` 与修复建议。
