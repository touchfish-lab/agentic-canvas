# Proposal: mindmap-template-and-lod-polish

> 关联 Issue：#298

## 背景与问题

当前用户发出「画一个计算机网络的思维导图」等通用思维导图请求时，会出现四类明显影响体验的问题：

1. **模板路由错配**：结构化路由门禁把「思维导图 / 脑图 / 信息架构」统一强制路由到 `product-mindmap`（产品结构 + 参数速览卡），且 `validateSceneSpec` 强制要求 `specs` 必填 1–8 项，导致普通知识导图右半边被强行塞入「参数速览」白卡与「适合人群」小字。
2. **导图布局单薄且缺乏层级**：`product-mindmap` 仅支持单层扁平分支，且被挤压在画布左半窄栏，连线堆叠成单一折线支架，视觉呆板。
3. **LOD 中景阈值偏高导致全览普遍截断**：自动适配缩放通常落在 `70%–85%`，但 `LOD_NEAR_SCALE = 1.0` 会使所有 `< 100%` 缩放掉入中景模式并把节点正文截断为 24 字符 + `…`。
4. **产品参数卡比例失衡与缩字**：`product-mindmap` 右卡片高度固定 `620px` 导致中间出现大段留白，`suitableFor` 文本框仅 `28px` 高导致多行时被 `fitFontSize` 缩成极小字体。

## 目标与变更内容

1. **新增通用思维导图模板 `mindmap`**：支持 `root` + 多层级 `branches[].children`（最多 3 级）、`balanced`（左右双翼放射）与 `right`（向右展开树）两种版式、动态文本高度测量、协调的低饱和现代配色与平滑三次贝塞尔连线（`pathStyle: 'bezier'`），无需编造 `specs` 参数卡。
2. **拆分结构化路由**：思维导图 / 脑图 / 知识图谱 / 信息架构路由到 `mindmap`；产品结构与规格说明保留 `product-mindmap`。
3. **渲染层新增平滑贝塞尔连线支持**：扩展 `connectorPath.ts` 与 `ElementView.tsx`，支持 `style.pathStyle === 'bezier'` 平滑曲线路径与中点计算，不修改 `src/shared/` 公共契约。
4. **修复 `product-mindmap` 视觉与留白**：右卡片高度按实际内容自适应，消除中间空洞，修正 `intro` / `suitableFor` / `conclusion` 多行高度，统一节点配色与曲线连线。
5. **优化 LOD 中景阈值**：将 `LOD_NEAR_SCALE` 调整为 `0.65`、`LOD_SUMMARY_MAX_CHARS` 调整为 `36`，让常见 `65%–95%` 自动适配视图显示完整清晰文本。
6. **打通工具、编辑器与评测**：同步更新 `create_scene`、`reflow_scene`、`SceneEditor`、`renderCanvasContext`、`mock-planner` 与 `evals/cases/w1-generation.ts`。

## 非目标

- 不改动 `src/shared/` 公共类型定义；
- 不改变缩放手势或缩放上下限；
- 不恢复已下线的海报模板。
