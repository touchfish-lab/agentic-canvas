# Proposal: 导出成败反馈与「包含归因角标」开关

## 为什么做

2026-12-05 产品体验巡查（`main@8b50119`，Mock 模式，深色主题）发现导出有两处体验问题：

1. **导出没有反馈。** 导出菜单的四项里，只有「导出故障复现包」会弹轻提示；导出 SVG、PNG、JSON 三项点击后界面上没有任何变化，全靠浏览器自己的下载提示。若浏览器拦截了下载，或 PNG 生成失败（`src/canvas/export.ts` 里 PNG 失败是静默的，直接回落成 SVG 字符串而不下载），用户完全不知道发生了什么。经命令面板触发而画布尚未显示时，导出同样是无任何反馈的空操作。
2. **导出图带角标。** 每个元素右上角常驻的归因角标（「我」「AI」，`data-role="attribution-badge"`，连同归因描边）不在导出时清理的瞬态层列表里，所以 SVG 和 PNG 里每个节点和连线上都带着这个小角标。导出菜单写明的用途是「适合文档插入与汇报演示」，这种图不适合直接使用。

目标：导出有明确的成败反馈；导出内容默认干净，需要角标时可以选。

## 改动范围

1. **导出函数返回结果**（`src/canvas/export.ts`）：
   - `serializeCanvasSvg` 增加可选参数「是否保留归因角标」，默认不保留；SVG 与 PNG 共用同一份序列化逻辑。
   - `exportCanvasAsSvg` / `exportCanvasAsJson` / `exportCanvasAsPng` / `exportCanvasReproBundle` 统一返回导出结果：成功时带实际下载的文件名，失败时带面向用户的原因。PNG 的各条失败分支（无法创建图像画布、图像解码失败、生成过程异常）不再静默回落。
2. **导出反馈**（`src/app/App.tsx`）：四种导出成功后统一弹轻提示「已导出 <文件名>」，失败时弹失败提示并说明原因；画布尚未显示（导出拿不到画布 SVG）时同样给出失败提示。
3. **「包含归因角标」开关**（`src/app/App.tsx`、`src/app/styles.css`）：导出菜单在三个常规导出项之后、「开发者」分组之前新增开关，默认关闭，选择记入本地偏好（新增 `src/app/exportPreference.ts`）。开关打开但画布当前未显示归因角标时，菜单内给出提示。
4. **顺手项（#150 交接）**：导出菜单 JSON 项的说明文字去掉内部类型名「CanvasDocument」，改为说明用途。
5. **测试**：单测 `src/canvas/__tests__/export.test.tsx`、`src/app/__tests__/exportPreference.test.ts`、`src/app/__tests__/export-feedback-and-badge-toggle.test.tsx`；真机 E2E `e2e/specs/f9-ux-audit/issue-161-export-feedback-badge.spec.ts`（`@F9.19`）并在功能矩阵登记 `F9.19`。

## 非目标（Non-goals）

- 不做选区导出与倍率选择；不改导出文件的命名规则。
- 不改缩放条「归因」按钮与设置抽屉「元素归因着色」的默认值和行为（画布上角标默认显示保持不变）。
- 不改故障复现包的文件格式与脱敏逻辑，不移动 `export-repro-btn`（仍在导出菜单底部默认收起的「开发者」分组内）。
- 归因筛选（图例点击聚光）造成的元素半透明弱化属于画布查看态，本次不处理。
- 不改 `src/shared/` 公共契约；不破坏既有 `data-testid`（`export-menu-btn` / `export-svg-btn` / `export-png-btn` / `export-json-btn` / `export-repro-btn` / `export-popover`）与按钮文案。
- 全站字号下限由另一条 issue 统一治理；本 change 只保证新增界面样式字号不小于 12px。

## 关联

- GitHub Issue: `#161`
- 增量规格：`specs/canvas-rendering/spec.md`、`specs/workbench-ui/spec.md`
- 关联 Issue：`#150`（「开发者」分组与内部文案清理，本 change 在其基础上实现）
