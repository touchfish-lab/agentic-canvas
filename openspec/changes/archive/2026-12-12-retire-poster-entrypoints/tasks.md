## 1. OpenSpec 规格与工具收窄

- [x] 1.1 创建 `retire-poster-entrypoints` OpenSpec 变更（`scene-routing` / `editorial-poster` / `art-direction`）并校验通过
- [x] 1.2 收窄 `src/tools/builtin/create-scene.ts` 的 `template` enum 为 `['product-mindmap', 'timeline', 'comparison-table']`，移除海报参数与文案，并在 `reflow-scene.ts` / `create-elements.ts` 同步下线海报入口

## 2. Agent 与界面清理

- [x] 2.1 清理 `src/agent/context/render.ts`、`src/agent/skills/catalog.ts`、`src/agent/quality/scene-routing.ts`、`src/agent/runtime/mock-planner.ts` 中的海报文案与路由
- [x] 2.2 更新 `src/app/ui/SceneEditor.tsx`，移除海报表单并在遇到历史非支持模板时展示只读提示
- [x] 2.3 在 `src/canvas/layout/productPoster.ts` 与 `editorialPoster.ts` 文件头添加「已下线：不再对模型与界面暴露，保留备用」注释

## 3. 测试与评测更新

- [x] 3.1 更新 `create-scene.test.ts`、`reflow-scene.test.ts`、`scene-routing.test.ts`、`mock-planner-honesty.test.ts`、`mock-first-run-honesty.test.tsx` 等单测，新增 schema 枚举及海报入参拦截断言
- [x] 3.2 从 `evals/cases/w1-generation.ts` 删除 `w1-06-launch-poster`，更新 `evals/__tests__/eval-framework.test.ts` 并重新生成 `evals/reports/latest.*`
- [x] 3.3 确认 `src/agent/` 与 `src/app/` 非测试代码 `grep -rni "海报\|poster"` 为 0，且 CI 全量本地校验通过
