# Design: 下线海报场景入口

## Context

- `create_scene` 对外暴露的 `inputSchema` 决定模型可见的工具参数契约；`ToolRegistry.execute` 内置 `ajv` / schema 校验会拒绝不在 `enum` 中的 `template` 并返回 `invalid_params` 错误。
- `src/canvas/layout/productPoster.ts`、`editorialPoster.ts`、`inferStyle.ts`、`typography.ts` 及 `src/shared/element.ts` 中的类型仍需保留编译与既有引擎单测，确保后续恢复或离线查看旧文档时不破坏数据模型。

## Decisions

1. **工具入参严格收窄**：`createSceneTool.inputSchema.properties.template.enum` 仅保留 `['product-mindmap', 'timeline', 'comparison-table']`，并同步移除 `kicker`、`stats`、`footer`、`artDirection`、`price` 等海报专属参数，防止模型在 schema 层面继续尝试构造海报参数。`buildScene` 与 `reflow-scene.ts` 额外增加防御性模板校验，避免绕过 schema 的直接调用。
2. **Agent 与 App 全量清理**：`src/agent/` 与 `src/app/` 非测试代码中通过不区分大小写检索 `海报|poster` 确保 0 命中。`SceneEditor.tsx` 通过白名单 `SUPPORTED_SCENE_TEMPLATES` 判断受支持模板，对历史遗留的其它模板展示只读提示而不露出 `poster` 词条。
3. **评测集与文档对齐**：从 `W1_GENERATION_CASES` 移除 `w1-06-launch-poster`（36 题调整为 35 题），同步更新 `evals/__tests__/eval-framework.test.ts` 与 `evals/reports/latest.*`。
