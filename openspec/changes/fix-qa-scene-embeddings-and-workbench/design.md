## Context

多个真实端到端测试暴露出跨层小缺陷：场景布局层硬编码浅色画布墨色、路由门禁对调用拓扑架构图过于刚性、服务端配置盲目复用不支持向量接口的服务商、画布 Store 缺少反向空场景清理、命令面板 `useMemo` 闭包过期以及两处浮层定位冲突。

## Decisions

1. **主题自适应场景标题**：`ElementView.tsx` 渲染 `text` 元素时采用 `style.color ?? canvasTheme.textColor`。因此 `productMindmap`、`comparisonTable` 与无底图 `timeline` 的无底板主副标题省略 `color`（副标题附带 `opacity: 0.76`）即可自动适配全部 8 套浅/深主题；位于浅色卡片内的文字保留深墨色以确保对比度。
2. **架构图路由细分**：保留普通「架构图 / 结构图 / 思维导图」到 `product-mindmap` 的既有契约，仅当提示词明确包含节点间调用链路/连线/数据流拓扑诉求（如 `调用关系|连线|数据流|流向|调用链|消息队列`）时放行 `create_elements`，避免强制套入单根纵排树模板。
3. **Embeddings 复用黑名单**：在 `provider-config.ts` 增加 `supportsOpenAIEmbeddings(preset, baseURL)`，对 `deepseek` 预设或 `api.deepseek.com` / `*.deepseek.com` 禁止自动复用（仍完全尊重显式 `EMBEDDING_API_KEY` / `EMBEDDING_BASE_URL` 环境变量）。
4. **事务级空场景清理**：在 `CanvasStore.applyTransaction` 中追踪本事务内发生子元素删除的 `touchedSceneIds`；待本事务全部操作执行完毕后，若某受影响 `scene` 仍存在且已无任何子元素，则级联删除该空 `scene`（并同步清理连线）。因为发生在全部操作之后，`reflow_scene`（同事务先删后建）不会误删；且 `useCanvasUndo` 基于前后文档 diff 计算逆操作，支持单步 `Ctrl+Z` 完整还原。
5. **命令面板 Ref 桥接与浮层定位**：将 `handleNewCanvas` / `openMermaidStudio` 通过最新回调 Ref 透传给 `paletteCommands` 消除过期闭包；`.app-global-toast` 统一设为 `top: 62px`（专注模式无顶栏时 `top: 18px`）；`.is-zen-mode .zoom-pill.viewport-bar` 移至右上角 `top: 14px; right: 18px; left: auto; bottom: auto`。

## Risks

- 检查现有 `productMindmap` / `comparisonTable` / `timeline` / `scene-routing` / `store` 单测是否断言硬编码 `#0f172a` 或空 `scene` 残留，确保完全兼容或更新契约。
