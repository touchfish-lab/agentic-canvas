# 任务清单：landing-blank-entry-dedupe

> 关联 Issue：#162 · 负责人：`SummerOneTwo` · 功能点编号：`F9.20`

## 1. OpenSpec 规格先行

- [x] 1.1 创建 `landing-blank-entry-dedupe` 工件（proposal / specs / design / tasks）并通过 `openspec validate --strict`

## 2. 起始页入口去重

- [x] 2.1 `LandingHero.tsx` 移除输入框内带「+」的空白画布磁贴，保留下方「从空白画布开始」胶囊作为唯一入口
- [x] 2.2 清理磁贴的 `.landing-attach` 样式（`styles.css` / `themes.css` / `workbench.css`），全仓检索不到该类名

## 3. 测试

- [x] 3.1 新增单测 `src/app/__tests__/landing-blank-entry-dedupe.test.tsx`（空白画布入口只有一个且不带「+」；输入框内唯一的「+」属于「添加上下文」；点击唯一入口可进入空白画布工作区）
- [x] 3.2 新增真机 E2E `e2e/specs/f9-ux-audit/issue-162-landing-blank-entry.spec.ts`（标签 `@F9.20`：入口唯一且无「+」；1440×900 与 1366×768 浅色 / 深色下示例胶囊与入口用 `boundingBox` 断言不换行、不重叠）并在 `e2e/helpers/feature-matrix.ts` 的 F9 区块登记 `F9.20`
- [x] 3.3 同步公共真机入口 `openBlankCanvasWorkspace` / `openSeededCanvasWorkspace` 与 `@F2.6`、`@F3.4` 中依赖被移除入口的定位器

## 4. 全量校验

- [x] 4.1 通过统一门禁脚本（`lint`、`format:check`、`typecheck`、`test`、`build`、`build:server`、`eval:mock`、`test:matrix`、`openspec validate --all --strict`、全量真机 E2E）：`gates.sh <worktree> --e2e-full --port 4206`
