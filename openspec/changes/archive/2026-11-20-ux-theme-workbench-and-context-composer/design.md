# 设计说明：ux-theme-workbench-and-context-composer

## 1. 三态统一主题（`light` / `dark` / `system`）

- `WorkbenchTheme` 扩展为 `'system' | 'light' | 'dark'`，默认 `'system'`；新增纯函数 `resolveEffectiveTheme(pref, prefersDark)` 并订阅 `window.matchMedia('(prefers-color-scheme: dark)')`。
- 根节点 `.app-shell` 无论处于落地页还是画布工作台，均统一输出 `data-theme={effectiveTheme}` 与 `data-theme-pref={workbenchPrefs.theme}`，彻底消除视图切换时的闪屏割裂。
- 深色模式采用柔和炭灰体系（主背景 `#16181d`、侧栏/面板 `#1d2027`、柔灰画纸 `#f3f4f6`），既避免黑底纯白刺眼，又保证所有既有浅色场景模板与 SVG/PNG 导出色彩完全保真。

## 2. 工作台减法与单一主 AI 入口

- 移除画布舞台底部的 `<CanvasComposer>`，仅保留轻巧居中的 `<FloatingToolbar>`（并增加响应式紧凑模式确保 1024px 下完整可见不裁切）。
- 右侧协作舱默认 Tab 为 `'agent'`（AI 协作），新增 `rightCollapsed` 状态与一键收起/展开切换，收起后画布可占满主视野。
- 顶栏精简为标题副文本（含 `元素 N` 计数）、撤销/重做、模型状态胶囊（Mock 且未配真实模型时提供一键前往设置）、体检、导出、协同、主题切换、命令面板与「画布更多菜单（含关闭画布）」。

## 3. 统一 `+ Add Context`、`@ 提及` 与 `/` Skills

- 新增 `src/agent/skills/catalog.ts` 定义 5 个带结构化引导与推荐工具约束的画布技能。
- 扩展 `src/agent/context/`（零修改 `src/shared/`）：`BuildContextOptions` 新增 `mentionedIds?: readonly string[]`，`CanvasContext` 新增 `mentioned?: readonly ContextElement[]`（免受预算裁剪）并在 `IDENTITY_SECTION` 中声明优先针对 `mentioned` 目标元素作答或修改。
- 新增 `src/agent/panel/ContextComposerBar.tsx` 统一承接落地页与右侧 AI 面板的输入体验：`+` 弹出菜单 + `@` 实时搜索高亮节点生成可删胶囊 + `/` 实时筛选画布技能 + 一键导入 `.json`/`.repro.json`。
