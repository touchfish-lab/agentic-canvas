# 设计说明：post-audit-cleanup-and-placeholder-tests

## 1. 样式表去重（`src/app/styles/themes.css`）

- 现状：`src/app/styles/themes.css` 第 1175–1250 行与第 1252–1327 行逐字节一致，均定义「8. 深色作用域遗留组件对比度对齐」。
- 方案：直接删除第 1252–1327 行重复块，保留第 1175–1250 行唯一定义。不改变任何选择器的最终生效样式。

## 2. 文档计数同步（`AGENTS.md` / `docs/QA-AND-EVAL-FRAMEWORK.md`）

- `AGENTS.md:84`：`40 项 E2E 功能追踪矩阵覆盖校验` → `63 项 E2E 功能追踪矩阵覆盖校验`。
- `docs/QA-AND-EVAL-FRAMEWORK.md:15`：在括号内补充「以及 F9 23 项体验巡查回归（`#143`~`#165`）」，并将 `**40/40（100%）**` 更新为 `**63/63（100%）**`。

## 3. `placeholderColor.ts` 单元测试（`src/canvas/interactions/__tests__/placeholderColor.test.ts`）

使用纯 vitest 覆盖以下行为契约：
- `parseColor`：3 位/6 位 hex（含大小写与首尾空白）、`rgb(...)`、`rgba(...)`（含小数与逗号/空格分隔），以及空字符串、命名色、残缺 hex 等非法输入返回 `null`；
- `contrastRatio`：纯黑/纯白约 21:1、同色为 1:1、参数顺序对称性；
- `placeholderColorFor`：
  1. 遍历 `THEME_PRESETS` 全部 8 套主题的 `(canvas.textColor, canvas.background)`，验证返回 `#rrggbb` 格式且与 `canvas.background` 对比度 `>= PLACEHOLDER_MIN_CONTRAST`（4.5）；
  2. 验证低对比度墨色叠加场景（如 `#555555` 在 `#ffffff` 上）会按 0.05 步长提升 alpha 直至达标，而非停留在不足 4.5:1 的 0.55；
  3. **回退分支 1**：`textColor` 或 `backgroundColor` 无法解析时原样返回 `textColor`；
  4. **回退分支 2**：墨色本身与纸面对比度已 `< 4.5:1`（如 `#777777` 在 `#999999` 上）时遍历结束退回原样 `textColor`。
