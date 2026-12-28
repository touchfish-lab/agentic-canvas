# Design: 精简指令栏辅助状态样式

## D1. 保持 `.composer-spacer` 为纯弹性占位元素

- 移除 `src/app/styles.css` 中 `.app-shell[data-search-ready='true'] .composer-actions .composer-spacer::before` 注入的 `content: '可联网'` 文本，恢复 `.composer-spacer` 单纯的 `flex: 1` 布局职责，避免在已配置联网搜索时占用控制栏宽度或引发布局拥挤。
- 保留 `App.tsx` 根节点上的 `data-search-ready` 数据属性与实际搜索流程（包含运行中实时展示搜索关键词状态），不影响任何功能逻辑。

## D2. 统一画布权限选择器与同排控件的中性视觉风格

- 移除 `src/app/styles/workbench.css` 中 `.composer-write-mode-trigger.is-read-only`（浅色与深色两段规则）的琥珀色背景与内描边高亮。
- `CanvasWriteModeSelect` 在 `writeMode === 'ask'` 时继续通过 `is-engaged` 维持清晰文字前景色，并结合锁形图标（`MiniLockIcon`）与「只读」文案清晰区分编辑态，与同排模型选择器和思考强度选择器保持一致的中性视觉语言。

## D3. 样式契约测试

- 在 `src/agent/panel/__tests__/canvas-write-mode.test.tsx` 中读取 `src/app/styles.css` 与 `src/app/styles/workbench.css` 源码，断言上述两处冗余规则不存在，保障后续样式演进不发生回归。
