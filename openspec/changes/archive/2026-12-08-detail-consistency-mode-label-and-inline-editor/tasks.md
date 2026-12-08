# 任务清单：detail-consistency-mode-label-and-inline-editor

> 关联 Issue：#164 · 分支：`ux/w1-164`（分支由编排者基于公共基线 `df40a0a` 创建）

## 1. OpenSpec 规格先行

- [x] 1.1 创建 change 四件工件（proposal / specs / design / tasks）与 `.openspec.yaml`
- [x] 1.2 `npx -y @fission-ai/openspec@1.14.0 validate detail-consistency-mode-label-and-inline-editor --strict` 通过

## 2. 模式名括号统一为全角

- [x] 2.1 `src/app/App.tsx` 的 Mock 候选模式名改为全角括号的「Mock（离线演示）」
- [x] 2.2 同步引用旧写法的单测夹具：`src/agent/panel/__tests__/AgentPanelMode.test.tsx`、`src/app/__tests__/settings-drawer.test.tsx`
- [x] 2.3 新增 `src/app/__tests__/mode-label-punctuation.test.tsx`，断言落地页与工作台顶栏实际渲染的模式名

## 3. 就地编辑器配色跟随画布视觉主题

- [x] 3.1 `src/canvas/interactions/InlineTextEditor.tsx` 新增 `canvasTheme` 入参：编辑态底色取画布纸面色、文字色取主题默认墨色，缺省回落默认浅色画布主题
- [x] 3.2 `src/app/App.tsx` 向行内编辑器透传 `activePreset.canvas`
- [x] 3.3 新增组件级单测 `src/canvas/__tests__/inline-text-editor-theme.test.tsx`（8 套预设取值、明暗极性、对比度、交互行为不变）
- [x] 3.4 新增 App 接线单测 `src/app/__tests__/inline-editor-theme.test.tsx`（深色 / 浅色主题与双击空白新建三条路径）

## 4. 真机 E2E 与全量校验

- [x] 4.1 新增 `e2e/specs/f9-ux-audit/issue-164-mode-label-and-inline-editor.spec.ts`（`@F9.22`，8 套预设实测编辑态文字对比度 + 模式名文案）
- [x] 4.2 在 `e2e/helpers/feature-matrix.ts` 的 F9 区块注释下登记 `F9.22`
- [x] 4.3 门禁脚本全部 PASS（lint / format:check / typecheck / test / build / build:server / eval:mock / test:matrix / openspec validate --all --strict / 全量 Playwright E2E）
