# 任务清单：auto-apply-toggle-clarity

> 关联 Issue：#158 · 负责人：`SummerOneTwo` · E2E 功能点：`F9.16`

## 1. OpenSpec 规格先行

- [x] 1.1 创建 `auto-apply-toggle-clarity` 工件（proposal / specs / design / tasks / `.openspec.yaml`）
- [x] 1.2 `openspec validate auto-apply-toggle-clarity --strict` 与 `validate --all --strict` 通过

## 2. 应用方式开关（`src/agent/panel/AgentPanel.tsx`）

- [x] 2.1 把单颗变文案开关改为「自动应用 | 改动前先预览」两选项模式开关（`role="group"`），生效项带 `active` 与 `aria-pressed="true"`
- [x] 2.2 保留 `data-testid="preview-mode-toggle"`，新增 `auto-apply-mode-toggle` 与 `apply-mode-switch`
- [x] 2.3 悬停提示按「已生效 → 当前为… / 未生效 → 点击后切换为…」生成，文案集中定义供两处入口共用
- [x] 2.4 点击已生效选项不回传；`onPreviewModeChange` 接口与预览 / 确认流程行为不变

## 3. 激活 / 未激活样式（`workbench.css`、`themes.css`）

- [x] 3.1 `workbench.css` 新增 `.composer-mode-switch` / `.composer-mode-option` / `.composer-mode-option.active` 基础样式（字号不小于 12px）
- [x] 3.2 `themes.css` 用 `--ac-*` 主题 token 覆盖轨道、未激活项与激活项样式，8 套预设下均可区分
- [x] 3.3 `.composer-pill-toggle` 既有规则与其余输入框控件样式零改动

## 4. 测试

- [x] 4.1 新增 `src/agent/panel/__tests__/apply-mode-switch.test.tsx`：两种 `previewMode` 下的文案、`aria-pressed`、激活样式类、悬停提示、点击回传与两处形态一致
- [x] 4.2 新增 `e2e/specs/f9-ux-audit/issue-158-apply-mode-switch.spec.ts`（`@F9.16`）：行为结果 + 8 套预设 × 2 种模式的实测对比度 + 两处入口一致
- [x] 4.3 `e2e/helpers/feature-matrix.ts` 在 F9 区块注释下登记 `F9.16`
- [x] 4.4 既有引用 `preview-mode-toggle` 的用例（`@F4.3`、`@F4.7`）通过

## 5. 全量校验

- [x] 5.1 `gates.sh --e2e-full`（lint、format:check、typecheck、test、build、build:server、eval:mock、test:matrix、openspec、全量 E2E）全部 PASS
