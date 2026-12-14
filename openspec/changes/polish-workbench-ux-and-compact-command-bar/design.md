## Context
工作台已完成 M0~M4 核心能力与 8 套耐看主题系统，但在真实高频使用中仍暴露若干历史样式与交互债：底部指令栏叠放 4 行占去近 160px 高度，与右侧协作栏之间仅有从侧栏切回底栏的单向通路；思考过程与部分旧控件仍使用硬编码亮紫/薄荷绿；空白未命名草稿会同步入库导致刷新复活。

## Goals / Non-Goals
- Goals：在不破坏已有 69 项功能追踪矩阵与 8 套主题可访问性下限（字号 ≥ 12px、正文 ≥ 14px、对比度 ≥ 4.5:1）的前提下，完成交互减负、主题视觉统一、品牌标识升级与底部指令栏两行融合重构。
- Non-Goals：不改动 `src/shared/` 公共类型，不更改服务端代理协议或数据库 schema，不调整离线评测 35 题基线语义。

## Decisions
- **草稿自动清理**：在 `remotePersistence.ts` 中以 `isSubstantiveCanvasSession` 过滤默认标题空草稿，并在启动与画布切换/新建/复制/导入路径调用 `removeCanvasRecords(removedId, false)` 避免对从未落盘的草稿发出 404 DELETE 请求。
- **底部指令栏融合与「侧边」打开**：将 `WorkbenchControls` 与紧凑版 `TokenRing` 迁入 `.command-bar-actions` 单行工具栏，保持 `overflow: visible` 确保模型与思考强度弹层锚点零偏移；新增 `onOpenSidebar` 回调与 `PanelRightIcon`（定义在 `src/agent/panel/icons.tsx` 保持模块边界单向依赖），点击后退出专注模式、展开右侧 `agent` 标签并借助共享 `ComposerDraftContext` 无缝保留草稿。
- **主题视觉与品牌升级**：全局清除 `#0f766e` / `#6d28d9` / `#d3e2dd` 等硬编码色值，改为消费 `--ac-*` 令牌；移除每条 `ThinkingEntry` 重复渲染的 `.thinking-avatar` 并添加旋转折叠箭头；新增 `BrandLogoIcon` 替换侧栏通用星标并内联 SVG Favicon 至 `index.html`。

## Risks / Trade-offs
- 将模型选择器迁入单行工具栏后在极窄视口（660×700 且抽屉拖宽至上限）需依赖 `flex-wrap: wrap` 自动换行避免溢出，已通过 `unified-canvas-command-bar.spec.ts` 与 `provider-profiles.spec.ts` 明暗主题锚点检测实测验证。
- 底部指令栏隐藏空闲态快捷键提示行后，快捷提示继续由右侧协作舱与全屏对话的 `AgentPanel` 承载，保留 `shortcuts-help-platform-labels` 测试契约。
