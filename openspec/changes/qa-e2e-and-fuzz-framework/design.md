# 设计说明: 真机 100% 功能矩阵、混沌属性测试与自迭代回归机制

## 1. 真机 E2E 宿主与 100% 功能追踪矩阵

1. `playwright.config.ts` 通过 `webServer` 先完成前端与独立服务端构建，再以固定测试端口启动 `build/server/server/index.js`（默认离线 Mock 模式，零外部密钥依赖），使浏览器测试同时覆盖静态托管、`/api/*` 同源路由与 `/ws/collab` 协同中继。
2. 建立 `F1.1` ~ `F8.2` 共 32 个功能点的结构化注册表（`e2e/helpers/feature-matrix.ts`），每个 E2E 用例标题携带 `@F*` 标签；`scripts/verify-feature-matrix.ts` 扫描全套规格文件并验证 32 个功能点 100% 被绑定覆盖。

## 2. 独立 SVG/PNG 真机导出修复与故障复现包（Repro Bundle）

1. **XHTML 命名空间补齐**：`serializeCanvasSvg` 遍历克隆 SVG 中所有 `<foreignObject>` 的首个元素子节点，若缺失 `xmlns` 则显式写入 `http://www.w3.org/1999/xhtml`，确保独立 `.svg` 文件及 `exportCanvasAsPng` 通过 `Image` 解码绘制到 `<canvas>` 时节点文字完整可见。
2. **体验故障一键转回归快照**：在 `src/canvas/export.ts` 定义 `CanvasReproBundle`（`version: 1`、`exportedAt`、`title`、`document`、`transactions`、`selectedIds`、`sessionEvents`），在顶栏导出菜单（`data-testid="export-repro-btn"`）与全局命令面板提供一键下载；`e2e/specs/f9-regressions.spec.ts` 自动扫描 `e2e/fixtures/regressions/*.repro.json` 在真机加载验证不变量与渲染无异常。

## 3. 属性基混沌测试与种子自固化

1. `fuzz-invariants.test.ts`：使用 `fast-check` 生成随机创建（图形/文本/连线）、更新、删除、Agent 多步 `episode` 与 `revertEpisode` 操作序列，每步断言 `checkStructureInvariants` 通过且非关联元素不被误伤。
2. `fuzz-collab-lww.test.ts`：生成 3 个并发 `actorId` 的增删改连线事务流，以多种随机乱序排列投递给多个独立 `ElementLwwTracker + CanvasStore` 副本，断言所有副本最终元素状态深度一致且满足结构不变量。
3. 失败拦截器将触发断言失败的 `{ suite, seed, path }` 自动写入 `fuzz-seeds.json`，日常 `npm test` 固定优先回放全部历史反例种子。

## 4. 覆盖率与定向变异盲区扫描

1. `vitest.config.ts` 配置 V8 覆盖率采集；`scripts/audit-test-gaps.ts` 聚合核心模块分支覆盖率，并支持对指定源码执行轻量级布尔/比较符定向变异探针检测弱断言盲区。
