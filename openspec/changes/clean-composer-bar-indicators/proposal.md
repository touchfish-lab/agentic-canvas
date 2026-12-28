# Proposal: 移除指令栏「可联网」伪元素与 Ask 只读按钮琥珀色高亮样式

- 关联 Issue：#394
- 涉及模块：`app` / `agent`

## 为什么做

在 #390（PR #392）合并后，底部指令栏与对话输入控制栏仍存在两处冗余视觉样式：
1. `src/app/styles.css` 通过 `.app-shell[data-search-ready='true'] .composer-actions .composer-spacer::before` 在弹性空白占位符内注入 `可联网` 文本，在开启联网搜索时会挤占单行控制栏空间并产生与操作按钮不协调的孤立文本；
2. `src/app/styles/workbench.css` 为 `.composer-write-mode-trigger.is-read-only` 定义了额外的明暗主题琥珀色填充与边框高亮，而 Ask 只读状态已经通过锁形图标与「只读」文案明确标识，额外的高亮色块破坏了控制栏内模型、思考强度与权限选择器的一致中性视觉风格。

## 改动内容

1. 移除 `src/app/styles.css` 中的 `.app-shell[data-search-ready='true'] .composer-actions .composer-spacer::before` 规则；
2. 移除 `src/app/styles/workbench.css` 中的 `.composer-write-mode-trigger.is-read-only` 及其深色主题高亮覆盖规则，使只读状态沿用 `.composer-select-trigger.is-engaged` 中性样式；
3. 在 `src/agent/panel/__tests__/canvas-write-mode.test.tsx` 补充样式契约回归测试，防止两处冗余规则回退。

## 明确不做（Non-Goals）

- 不移除 `App.tsx` 上的 `data-search-ready` 状态属性与联网搜索功能；
- 不改变 `Ask 只读` 模式的锁形图标、文案、`data-write-mode` 属性、持久化或三道物理权限防线；
- 不改动 `src/shared/` 公共契约与历史归档文件。
