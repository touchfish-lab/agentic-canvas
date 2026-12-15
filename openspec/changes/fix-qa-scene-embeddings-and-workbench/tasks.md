## 1. 场景深色对比度与架构图路由 (#281)

- [x] 1.1 修复 `productMindmap.ts`、`comparisonTable.ts` 与无底图 `timeline.ts` 的无底板主副标题深色对比度，并加高 `productMindmap.ts` 参数卡底部结论胶囊
- [x] 1.2 优化 `src/agent/quality/scene-routing.ts`：对明确要求调用关系/连线/数据流的架构图放行 `create_elements`，保留常规结构图路由契约并补充单测

## 2. DeepSeek Embeddings 502 修复 (#282)

- [x] 2.1 在 `src/server/provider-config.ts` 中对 DeepSeek 预设与 `*.deepseek.com` 禁止自动复用 `/api/embeddings`，补充单测

## 3. 工作台与画布引擎 QA 修复 (#283)

- [x] 3.1 修复 `src/app/App.tsx` 中 `paletteCommands` 的 `handleNewCanvas` / `openMermaidStudio` 过期闭包，修正 Mermaid `new-canvas` Toast 撤销提示文案
- [x] 3.2 在 `src/canvas/store.ts` 中实现事务末尾空 `scene` 自动级联清理（兼容 `reflow_scene` 与 `Ctrl+Z` 还原），补充单测
- [x] 3.3 调整 `src/app/styles/workbench.css` 中 `.app-global-toast` 避让顶栏，调整 `src/app/styles/themes.css` 中专注模式缩放条至右上角

## 4. 全量验证

- [x] 4.1 通过全量本地校验（`eslint` / `prettier` / `typecheck` / `test` / `build` / `build:server` / `eval:mock` / `test:matrix` / `openspec validate`）

- [x] 4.2 更新 F9.5 专注模式缩放条定位与顶行避让回归测试 (#283)
