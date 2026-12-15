## Why

#281、#282、#283 · 在真实 DeepSeek V4.1 深度探索测试中连续发现 7 处可复现的产品缺陷：
1. 结构化场景（`product-mindmap` / `comparison-table` / 无底图 `timeline`）无底板主副标题硬编码 `#0f172a` / `#64748b`，在深色主题画布上对比度极低；`product-mindmap` 参数卡底部结论胶囊高度不足导致长文案裁切；带明确调用链路/连线拓扑诉求的架构图被强行拦截至纵向 `product-mindmap` 模板。
2. DeepSeek 等不支持 `/embeddings` 的服务商被 `getEmbeddingsOptions()` 自动复用，导致多轮 AI 操作持续触发 `POST /api/embeddings` 502 错误。
3. `paletteCommands` 的 `useMemo` 遗漏 `handleNewCanvas` / `openMermaidStudio` 依赖，导致命令面板点击「新建画布」因过期闭包失效。
4. `Ctrl+A` + `Delete` 删光某 `scene` 的全部子元素后，孤立的空 `scene` 容器框残留在画布与属性面板中。
5. `.app-global-toast` 位于 `top: 18px` 遮挡顶栏「撤销」「重做」「来源」按钮；Mermaid「新建独立画布承载」误提示单步撤销；专注无界模式下缩放条被底栏覆盖仅露出左下角半截 `-` 按钮。

## What Changes

- 场景布局与路由（#281）：移除无底板场景主副标题的深色硬编码以便自适应 8 套画布主题色，加高 `product-mindmap` 结论胶囊防裁切，并在 `scene-routing` 中对明确要求节点间调用关系/连线/数据流的架构图放行自由建图。
- 向量配置守卫（#282）：`provider-config.ts` 的 `getEmbeddingsOptions()` 禁止对已知不支持 `/embeddings` 的服务商（DeepSeek 预设或 `*.deepseek.com`）自动复用聊天配置。
- 工作台与画布引擎修复（#283）：使用 Ref 保持命令面板动作闭包新鲜；`CanvasStore.applyTransaction` 在事务末尾自动级联清理失去全部子元素的空 `scene`；调整 `.app-global-toast` 避让顶栏、修正 Mermaid 新建画布提示文案，并将专注模式缩放条移至右上角空闲区。

## Capabilities

### Modified Capabilities
- scene-layout: 结构化场景无底板标题自适应画布主题色及参数卡结论胶囊防裁切
- scene-routing: 明确要求服务间调用链路/连线的架构图放行自由建图
- server-host: 不支持 Embeddings 的服务商不自动复用 `/api/embeddings`
- canvas-store: 事务删光场景子元素时自动级联清理空场景容器
- workbench-ui: 修复命令面板新建画布闭包、全局 Toast 避让顶栏、Mermaid 新建画布文案与专注模式缩放条布局

## Impact

- 涉及文件：`src/canvas/layout/{productMindmap,comparisonTable,timeline}.ts`、`src/agent/quality/scene-routing.ts`、`src/server/provider-config.ts`、`src/canvas/store.ts`、`src/app/App.tsx`、`src/app/styles/{workbench,themes}.css` 及对应回归单测。
- 不改动 `src/shared/` 公共类型。
