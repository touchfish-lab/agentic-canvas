# 变更提案: 全功能真机 E2E 追踪矩阵、混沌属性测试与自迭代质量底座

## 为什么

1. 现有自动化测试运行于 Vitest（`node` + `jsdom`），缺少真实浏览器 SVG 几何布局、指针拖拽换算、`<foreignObject>` XHTML 独立导出渲染、Canvas 2D PNG 位图解码以及多独立浏览器上下文 WebSocket 实时协同覆盖。
2. 人工构造的常规单测难以穷举并发乱序协同与人机混编多步撤销的极端状态组合，且缺少从人工走查故障一键沉淀回归用例的闭环机制。

## 目标

- 搭建基于 `@playwright/test` 与独立生产宿主 `createAgenticServer` 的真机 Chromium E2E 测试套件，覆盖 F1~F8 共 32 个功能点并实施 100% 功能矩阵校验门禁。
- 修复真机回归中暴露的浏览器端缺陷：
  1. `serializeCanvasSvg` 补充 `<foreignObject>` XHTML `xmlns` 命名空间，且 `exportCanvasAsPng` 改用内联 `data:image/svg+xml` URL 消除 Chromium `blob:` URL 污染 `<canvas>` 导致的 PNG 导出静默失败；
  2. `CanvasView.tsx` 释放指针捕获并抑制抬手合成空白点击、为 `dblclick` 补充坐标回退命中，消除真机单击立即失焦与双击节点误建重叠文本框问题；
  3. 提升深浅主题 `.topbar` 层级并上移小地图停靠高度，消除顶栏弹层与底部悬浮工具岛的点击遮挡；
  4. 新增一键导出脱敏故障复现包（`CanvasReproBundle`）能力。
- 接入 `fast-check` 实现 Store/Undo 结构不变量与多端 LWW 乱序收敛属性测试（同步基于状态半格重构 `src/canvas/collab/lww.ts` 修复并发删改脑裂与乱序删除墓碑丢失缺陷），支持最小反例自动固化至 `fuzz-seeds.json`。
- 接入 `@vitest/coverage-v8` 与定向变异探针盲区审计脚本，并将真机 E2E 与矩阵校验并入 GitHub Actions CI 门禁。

## 范围与非目标

- 范围：`playwright.config.ts`、`e2e/`、`src/canvas/export.ts`、`src/canvas/renderer/CanvasView.tsx`、`src/canvas/collab/lww.ts`、`src/app/useCanvasUndo.ts`、`src/app/App.tsx`、`src/app/styles.css`、`src/app/styles/workbench.css`、`src/canvas/__tests__/fuzz-*.test.ts`、`scripts/`、构建配置与 `.github/workflows/ci.yml`。
- 非目标：不修改 `src/shared/` 任何冻结接口；多步 AI 工作流评测套件由独立变更 `agent-workflow-eval-suite` 承接。
