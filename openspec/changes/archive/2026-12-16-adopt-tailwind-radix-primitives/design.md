## Context
工作台此前全部交互控件（弹窗、抽屉、标签页、开关、命令面板、快捷键提示）均为手写原生标签与事件处理，`App.tsx` 也内联了大量顶栏、浮层和画布叠加层 JSX。直接套用 Tailwind 默认 Reset/Preflight 或默认 shadcn 类名会覆盖既有精致微调样式与 8 套主题变量，因此需要采用渐进接入策略。

## Goals / Non-Goals
- Goals：引入 Tailwind CSS v4 工具链与 Radix UI / shadcn 无障碍原语体系，拆清工作台 UI 模块职责，同时维持与原有 8 套主题、字体阶梯、对比度、E2E 几何契约 100% 一致的视觉表现。
- Non-Goals：不更改服务端接口、`src/shared/` 公共类型、Agent Runtime、工具协议与原有视觉设计风格。

## Decisions
1. **Tailwind CSS v4 无侵入分层加载**：在 `src/app/styles.css` 仅导入 `tailwindcss/theme.css` 与 `tailwindcss/utilities.css`（不导入 `preflight.css`），并将元素级 reset（`*`、`body`、`button` 等）收入 `@layer base`，避免压过 Tailwind utilities 与既有组件类优先级；通过 `@theme inline` 把 `--ac-*` / 遗留主题变量暴露为 Tailwind 语义令牌。
2. **`unstyled` 原语兼容契约**：为 `Button`、`Input`、`Kbd`、`Separator`、`Switch`、`Tabs`、`Dialog`、`CommandDialog` 增加 `unstyled` 开关；套用原有 CSS 类名时透传 `unstyled`，由既有样式表接管外观；新引入且无历史样式冲突的原语（如 `Tooltip`）直接使用 Tailwind + 主题令牌，并支持无外层 `TooltipProvider` 时自动回退（适配单独挂载组件的单元测试）。
3. **`.settings-switch` 与 `Tabs` DOM 适配**：在 `styles.css` 与 `workbench.css` 中同时兼容原生 `:checked` / `::after` 与 Radix `Switch` 的 `[data-state='checked']` / `[data-slot='switch-thumb']`；为 `SettingsDrawer` 与 `WorkbenchDrawer` 添加 `.settings-tabs-root { display: contents; }` 与 `.right-tabs-bar` 外框适配器，在维持 WAI-ARIA `tablist > tab` 结构的同时保持像素级一致排版。
4. **嵌套弹窗与 `Escape` 双路径兼容**：`SettingsDrawer` 同时保留 `window` `keydown`（兼容 Vitest `fireEvent.keyDown(window, { key: 'Escape' })`）与 `DialogContent` 的 `onEscapeKeyDown`（处理真实浏览器 DOM 事件，且排除 IME 组字态）；嵌套确认框 `ConfirmDialog` 在 `window` 捕获阶段调用 `stopPropagation()` 与 `modalGuard.ts` 协同，确保按 `Escape` 仅关闭顶层确认弹窗。

## Risks / Trade-offs
- 若后续新组件混用 Tailwind 工具类与旧 CSS 类，需注意保持既有 CSS 类在非分层或规范分层下的优先级；可通过逐步给新组件使用 Tailwind 令牌平滑演进。

## 回归边界
在组件测试中直接使用原语，分别向焦点元素和 window 派发 Escape。逐套核对主题变量与 Tailwind 映射。DOM 验证不能替代像素级视觉验收。
