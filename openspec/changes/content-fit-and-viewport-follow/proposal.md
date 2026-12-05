# Proposal: 生成内容视野跟随与「适应」按内容缩放（content-fit-and-viewport-follow）

## 为什么做

来源：2026-12-05 产品体验巡查（`main@8b50119`，Mock 模式，1440×900）。

画板是固定尺寸 1200×800。Mock / Agent 在已有内容上追加时，把新内容放到现有内容**下方**，多次生成后 y 坐标超过画板高度；生成完成后视图不会移动，「适应」按钮也只是把缩放复位为按画板适配的自动值并把平移归零，不按内容缩放。用户因此看不到 AI 的新产出，也找不回来。

实现前先在真实浏览器里核对过现状（Playwright，1440×900，连续 4 次「生成示例流程图」）：

- 第 3、4 次生成的内容落在画板下缘之外。它们的包围盒有一部分仍在舞台里，但在节点中心做命中测试会穿透到下层容器——**画板外的内容根本没有被渲染**：`.canvas-frame` 是 `overflow: hidden`，SVG 根节点默认 `overflow: hidden` 会裁掉 `viewBox` 之外的内容。所以只改「适应」的缩放还不够，必须同时让画板外的内容可见；
- 发送指令后焦点仍留在右侧输入框（内容已清空）。因此「用户正在输入」不能只用焦点来判断。

目标：Agent 的新产出永远能被用户看到；「适应」的语义是「看到全部内容」。

## 改动范围

1. **几何计算抽成纯函数**：新增 `src/app/viewportFit.ts`，包含按内容适配（`fitViewportToContent`）、视图跟随（`resolveViewportReveal`）、高亮居中（`centerViewportOnBox`）、滚轮平移范围（`resolveWheelPanLimits` / `resolvePanLimit`）与安全区（`resolveSafeArea`）。界面层只负责读取舞台与画板的实时布局后传入。
2. **「适应」按内容缩放**（`src/app/App.tsx` 的 `handleFitViewport`）：没有元素或元素都在画板内时与原先一致；有元素超出画板时按「画板 ∪ 全部元素」的包围盒缩放（留边距）并居中，缩放夹取在 `MIN_VIEWPORT_SCALE`–`MAX_VIEWPORT_SCALE` 内；进入「内容适配态」后舞台尺寸变化时重新适配。
3. **Agent 新增内容的视图跟随**（`src/app/App.tsx`）：一轮执行结束且本轮有新增元素不在可视范围内时，平滑移动视图使其进入视野；用户正按住指针或正在输入时延迟到操作结束。
4. **画板外的内容可见且可达**：
   - `src/app/styles.css`：工作台画板不再裁剪溢出内容，只把画布底色与底纹裁成圆角；
   - 高亮居中去掉写死的 ±700 / ±500 平移夹取，改为居中到安全区；
   - 滚轮平移范围在保底 ±800 / ±600 之上随内容范围放大。
5. **Mock 追加生成的边界策略**（`src/agent/runtime/mock-planner.ts` 的 `computeNextVerticalBaseY`）：明确「允许超出画板」，并增加「一组内容不骑跨画板下边缘」的规则。真实 Agent 的布局约定不变（见 `design.md`）。
6. **测试**：纯函数单测、Mock 边界单测、App 级 jsdom 用例，以及一条 `@F9.4` 真机 E2E（`e2e/specs/f9-ux-audit/issue-146-content-fit-and-follow.spec.ts`）。

## 非目标（Non-goals）

- 不改工具协议 schema（`src/shared/tool-protocol.ts`），`src/shared/` 零改动。
- 不做无限画布重构；不做视口状态（缩放 / 平移）的持久化。
- 不改画板尺寸（1200×800）与用户拖拽的夹取规则：手工拖动仍被限制在画板内。
- 不修改真实 Agent 的提示词布局约定（仍建议把元素放在 `(40,40)–(1160,760)` 内），不引入硬性夹取。
- SVG / PNG / JSON 导出范围不变，仍为画板尺寸；小地图仍只呈现画板范围。
- 不重做 #145 的「新建元素落在视口中心」与 #160 的「尚未定稿」台账；视图跟随不触碰草稿台账。

## 关联

- GitHub Issue: `#146`
- 增量规格：`specs/canvas-interactions/spec.md`、`specs/canvas-rendering/spec.md`、`specs/agent-runtime/spec.md`
- 相邻 change：`viewport-centered-element-spawn`（#145，手工新建落点；明确把「Agent 生成后的视图跟随」与「按内容适配的适应按钮」留给本 change）
