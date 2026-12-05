# Proposal: 选中工具条文字保持单行并按优先级收纳（selection-toolbar-layout-fix）

## 为什么做

选中元素后出现的浮动工具条，在右侧协作面板展开时文字被挤压折行（来源：2026-12-05 产品体验巡查，`main@8b50119`，`#147`）：

| 窗口 | 「已选 1」 | 「就地微调」 | 「交由 AI 优化」 |
| --- | --- | --- | --- |
| 1440×900，右侧面板展开 | 折成两行 | 折成两行 | 被截成「AI 优…」 |
| 1366×768，右侧面板展开 | 折成两行 | 四个字竖排并溢出按钮 | 被截断 |
| 1440×900，右侧面板收起 | 正常 | 正常 | 正常 |

这是 `#138` 引入「就地微调」「交由 AI 优化」后出现的回归。根因有两层：

1. 工具条外层容器用 `left: 50%` 加 `translateX(-50%)` 居中，绝对定位的收缩宽度最多只拿得到画布舞台的一半——舞台 836px 时只有 418px，而单选时工具条的自然宽度约 483px、多选 12 个元素时约 628px，空间根本不够用。
2. 工具条子项没有 `white-space: nowrap` 与 `flex-shrink: 0`，空间不够时 flex 子项被压缩，文字随之折行。

实测同一问题在更窄的窗口下面板收起时也存在：1024 宽收起时舞台 806px，一半是 403px，同样放不下。

目标是：任何面板状态与常见窗口宽度下，工具条文字单行完整显示；确实放不下时按优先级收纳而不是压缩文字，收纳后的动作仍能从「更多」里点到。

## 改动范围

1. **容器与宽度规则**（`src/app/styles/themes.css`、`src/app/styles/workbench.css`）
   - `.selection-toolbar-wrap` 改为按整个画布舞台居中（两侧各留 12px），而不是只占舞台的一半。
   - `.selection-toolbar` 及其全部子项（`.selbar-count`、`.selbar-divider`、`.selbar-swatches`、`.selbar-swatch`、`.selbar-btn`、`.selbar-icon-btn`、`.selbar-ai-btn`、`.selbar-inline-btn`）统一 `white-space: nowrap` 与 `flex-shrink: 0`；工具条自身允许被外层最大宽度约束，以便实测内容是否放得下。
2. **按优先级收纳**（`src/app/ui/SelectionToolbar.tsx`，新增 `src/app/ui/selectionToolbarLayout.ts`）
   - 每次渲染后实测工具条内容是否溢出，溢出就升一级收纳，共三级：先收快速换色色板，再收排布 / 复制 / 操作日志，最后才收「就地微调」；「已选 N」计数、删除与「交由 AI 优化」始终留在工具条上。
   - 画布舞台或工具条自身尺寸变化（窗口缩放、右侧面板展开 / 收起 / 拖拽）时经 `ResizeObserver` 从头重新适配，舞台变宽后恢复内联。
   - 新增「更多」入口（`selection-more-toggle`）与弹层（`selection-more-popover`）：收纳进去的动作保持原有行为；弹层支持 `Esc` 收起、方向键 / `Home` / `End` 移动焦点、点击外部收起，焦点移动不滚动画布舞台。
3. **测试**
   - 收纳决策的纯逻辑单测与组件级 jsdom 用例。
   - `@F9.5` 真机 E2E：`e2e/specs/f9-ux-audit/issue-147-selection-toolbar-layout.spec.ts`，并在功能追踪矩阵登记 `F9.5`。

## 非目标（Non-goals）

- 不改工具条的动作集合与图标风格：「更多」只是把既有动作换个位置，不新增、不删除动作。
- 不调整工具条既有文字的字号（归同批 issue「界面文字普遍小于 12px」，`#148`）；新增的「更多」弹层文字按现行规范取 12px。
- 不改就地微调气泡自身的宽度规则。
- 不修改 `src/shared/`、既有 `data-testid`（`selection-toolbar`、`selection-inline-ai-toggle`、`selection-ask-ai` 等）与按钮文案。
- 不处理极窄窗口下工具条与左上角缩放控件的重叠，这与本次回归无关。

## 关联

- GitHub Issue: `#147`
- 增量规格：`specs/workbench-ui/spec.md`
- 相邻 issue：`#138`（引入就地微调与交由 AI 优化）、`#148`（界面文字字号）
