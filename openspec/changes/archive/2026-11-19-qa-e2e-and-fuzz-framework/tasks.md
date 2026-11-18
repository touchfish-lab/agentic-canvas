# 任务清单: qa-e2e-and-fuzz-framework

> 关联 Issue: #112 · 负责人: `SummerOneTwo × A线`

## 1. OpenSpec 规格与依赖基建

- [x] 1.1 创建 Issue #112、切出 `feat/qa-e2e-and-fuzz-framework` 并完成 OpenSpec 工件严格校验
- [x] 1.2 安装 `@playwright/test`、`@vitest/coverage-v8`、`fast-check`、`tsx`，更新 `vitest.config.ts`、`tsconfig.qa.json`、`eslint.config.js` 与 `.gitignore`

## 2. 真机交互/导出缺陷修复与体验故障复现包（Repro Bundle）

- [x] 2.1 在 `src/canvas/export.ts` 补齐 `serializeCanvasSvg` 的 `<foreignObject>` XHTML `xmlns` 属性及内联 `data:image/svg+xml` 防污染 PNG 导出，并实现 `CanvasReproBundle` 序列化、解析校验与导出函数及单元测试
- [x] 2.2 在 `src/app/App.tsx` 导出弹层（`export-repro-btn`）与全局命令面板接入「导出故障复现包」入口，并修复 `CanvasView.tsx` 指针捕获点击/双击重定向与顶栏/小地图层级重叠问题

## 3. 属性基混沌模糊测试、LWW 状态半格加固与盲区扫描脚本

- [x] 3.1 基于状态半格重构 `src/canvas/collab/lww.ts` 消除并发删改脑裂，实现 `src/canvas/__tests__/fuzz-invariants.test.ts`、`fuzz-collab-lww.test.ts` 与 `fuzz-seeds.json` 种子回放及自动固化机制
- [x] 3.2 实现 `scripts/audit-test-gaps.ts`（核心模块 V8 未覆盖分支提取与定向变异探针）

## 4. Playwright 真机 100% 功能矩阵 E2E 套件

- [x] 4.1 编写 `playwright.config.ts`、`e2e/helpers/feature-matrix.ts` 与 `scripts/verify-feature-matrix.ts`
- [x] 4.2 实现 F1~F8 全量 32 个功能点真机 E2E 用例与 `e2e/fixtures/regressions/*.repro.json` 自动回归加载用例

## 5. CI 门禁集成、文档与全套验收

- [x] 5.1 更新 `.github/workflows/ci.yml` 集成真机构建、功能矩阵 100% 校验与 Playwright E2E 门禁，并编写 `docs/QA-AND-EVAL-FRAMEWORK.md`
- [x] 5.2 通过全套本地门禁（`lint`、`format:check`、`typecheck`、`test`、`test:coverage`、`test:gaps`、`test:e2e`、`test:matrix`、`openspec validate --all --strict`）并提交 PR
