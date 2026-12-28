# Tasks: clean-composer-bar-indicators

- [x] 1. 移除 `src/app/styles.css` 中的 `.app-shell[data-search-ready='true'] .composer-actions .composer-spacer::before` 规则
- [x] 2. 移除 `src/app/styles/workbench.css` 中的 `.composer-write-mode-trigger.is-read-only` 明暗主题高亮规则
- [x] 3. 在 `src/agent/panel/__tests__/canvas-write-mode.test.tsx` 补充样式契约单测
- [x] 4. 运行本地全套非真机校验，提交 PR 并等待 GitHub Actions CI（含真机 Playwright E2E）通过
