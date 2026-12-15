## Context

体检胶囊受 #196（空闲出现、抑制条件、按签名暂不提示、卸载清空高亮）、#160（宽限期与标签）与多条 E2E（`idle-health-capsule`、`f7-f8-health-visual-config`、`issue-160-health-grace-labels`、`unified-canvas-command-bar`）约束：它们依赖 `health-capsule` / `health-capsule-fix` / `health-capsule-dismiss` 三个 testid、「检出 N 处问题」文案、`data-signature` 与悬停高亮全部问题元素的行为。`useIdle` 以 `[data-testid="health-capsule"]` 作为忽略选择器，胶囊内的指针操作不会让胶囊自毁。

## Goals / Non-Goals

- **Goals**：在完全保持上述契约的前提下，让用户能逐条看清、逐条定位、逐条处置问题，并让「重叠」可以离线即时修复。
- **Non-Goals**：
  - 不改 `rule-engine.ts` 的判定口径、评分与文案；不改 `src/shared/`。
  - 孤立 / 重复 / 层级混乱不做本地自动改写（语义需要人或 AI 判断），只提供逐条交给 AI。
  - 不做自动删除：清理空白图形必须二次确认。

## Decisions

1. **收起态布局零变化**：新增的 `.health-capsule-row` 使用 `display: contents`，收起时子元素仍是 `.health-capsule` 的直接弹性项，视觉与升级前一致；展开时 `.health-capsule.is-expanded` 切为纵向卡片。面板整体位于 `health-capsule` 根节点内部，因此面板上的指针按下沿用 `useIdle` 的忽略选择器，不会触发胶囊卸载。
2. **聚光层级**：根节点 `mouseenter` → 全部问题元素；卡片 `mouseenter` → 该问题元素；卡片 `mouseleave` → 全部问题元素；根节点 `mouseleave` → 清空。React 的 leave 事件由内向外派发，指针直接离开胶囊时最后一次调用一定是清空。
3. **错开算法（`resolveOverlaps`）**：
   - 被标记元素按阅读序（y → x → id）处理；其余自由节点与场景框视为不可移动障碍；
   - 每个元素先检查原位是否已满足「与障碍保持 16px 间距」，满足则不动（因此重叠对中阅读序靠前的元素保持原位）；
   - 否则在「紧贴某障碍四边」的候选点中按位移距离由近及远选取第一个可行点；都不可行再沿障碍与可用区边界扫描空隙。校验位置与提交位置一致；
   - 可用范围 = 画板 ∪ 当前全部内容包围盒，既不会把元素甩出画面，也不会因画板外已有内容而误判越界；
   - 任一元素无解时整体返回失败原因，不产出任何位移。
4. **提交与反馈**：位移通过既有 `commitBatchUpdates` 作为一条用户事务提交（归因、协同广播与撤销语义与手工拖动一致）；成功后文档变化会让胶囊按 #196 规则先隐藏，因此成功提示走全局 Toast（含撤销快捷键），失败提示留在卡片内。

## Risks / Trade-offs

- **只消除「被标记」的重叠**：未被规则标记的轻微交叠（交集 ≤ 30%）不会被移动，避免一次修复挪动用户未关注的元素。
- **错开后可能产生新的布局建议**：例如被挪动的元素离开原流程走向；仍可再次体检或交给 AI 深度修复，且始终可一步撤销。
