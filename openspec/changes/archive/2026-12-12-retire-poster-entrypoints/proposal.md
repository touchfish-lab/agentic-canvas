# Change: 下线海报场景的界面与工具入口（引擎代码保留）

## Why

`create_scene` 在同一套场景工具里并列「拓扑逻辑图（思维导图 / 时间线 / 对比表）」与「平面视觉海报（产品海报 / 编辑海报）」，容易让用户用平面海报的审美预期评判严谨的流程图与架构推演引擎，模糊产品边界。

本变更下线海报场景在界面、Agent 提示词、工具 schema 与评测集中的全部入口，把产品主轴立在「架构与逻辑推演」上；同时保留 `productPoster.ts` / `editorialPoster.ts` 排版引擎代码及底层类型，以备后用。

## What Changes

- `src/tools/builtin/create-scene.ts`：入参 schema 的 `template` enum 严格收窄为 `['product-mindmap', 'timeline', 'comparison-table']`，移除海报字段与文案，运行时显式拒绝海报模板。
- `src/tools/builtin/reflow-scene.ts` 与 `create-elements.ts`：拒绝海报模板重排并移除工具描述中的海报指引。
- `src/agent/context/render.ts`、`src/agent/skills/catalog.ts`、`src/agent/quality/scene-routing.ts`、`src/agent/runtime/mock-planner.ts`：全面清理海报引导文案、技能描述、路由规则与离线规划分支。
- `src/app/ui/SceneEditor.tsx`：移除海报模板表单与开关；对画布上已存的非当前支持模板场景给出只读提示，禁止保存重排。
- `src/canvas/layout/productPoster.ts` 与 `src/canvas/layout/editorialPoster.ts`：保留完整引擎代码，文件头添加「已下线：不再对模型与界面暴露，保留备用」注释。
- `evals/cases/w1-generation.ts` 与相关单测：删除 `w1-06-launch-poster` 评测题与海报工具测试，补齐 schema 枚举断言与海报拒绝单测，并重新生成 `evals/reports/latest.*`。
