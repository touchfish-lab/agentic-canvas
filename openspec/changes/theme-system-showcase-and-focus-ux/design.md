# Design: 主题系统、炫彩展示页、专注无界模式与就地 AI 交互

## 1. 声明式 Token 与三态主题融合机制

- **状态模型**：`WorkbenchPreferences` 在现有 `theme: 'system' | 'light' | 'dark'` 基础上新增 `lightPreset: LightThemePresetId`（默认 `'swiss-daylight'`）与 `darkPreset: DarkThemePresetId`（默认 `'linear-graphite'`）。
- **解析流程**：
  1. 由 `resolveEffectiveTheme(prefs.theme, systemPrefersDark)` 得到 `effectiveTheme: 'light' | 'dark'`；
  2. 由 `resolveActiveThemePreset(effectiveTheme, prefs.lightPreset, prefs.darkPreset)` 得到生效的 `ThemePreset`；
  3. 同步向 `document.documentElement` 与 `.app-shell` 写入 `data-theme={effectiveTheme}`、`data-preset={activePreset.id}` 以及 `--ac-*` / `--shell-*` CSS 变量。
- **选择任一主题预设的联动规则**：
  - 用户选择某套浅色预设（如 `warm-paper`）时，写入 `lightPreset = 'warm-paper'`；若当前 `effectiveTheme !== 'light'`，同步切换 `theme = 'light'`（否则保留 `system` 或 `light` 不打断跟随系统）；深色预设同理。
  - 顶栏既有亮/暗切换按钮（`theme-toggle-btn`）在 `light` 与 `dark` 之间切换时，自动切至各自记忆的 `lightPreset`（默认 `2A`）与 `darkPreset`（默认 `2B`）。

## 2. 画布默认渲染联动与 SVG/PNG 导出保真

- 在 `src/canvas/renderer/theme.ts` 定义 `CanvasVisualTheme`（纯具体色值与底纹类型，不依赖外部 CSS 变量）。
- `CanvasView` 与 `ElementView` 接收可选 `canvasTheme?: CanvasVisualTheme`：
  - 元素自身 `style.fill` / `style.stroke` / `style.color` 显式存在时，以元素自有样式为准（尊重用户或 AI 明确改过的颜色）；
  - 缺省时读取 `canvasTheme` 对应默认色（例如蓝图主题下默认矩形为透明底 + 白色线框 + 亮白文本 + 淡黄/青连线，日系便利贴采用淡彩柔和色板）；
  - 因全部 SVG `<rect>` / `<path>` / `<text>` 直接使用具体色字符串而非 CSS 变量，执行 `exportCanvasAsSvg` 与 `exportCanvasAsPng` 时所见即所得，不会导出透明或错色。

## 3. 炫彩产品展示页（Showcase）与去噪边界

- 常规落地页（`.app-shell.is-landing[data-preset]:not(.is-showcase)`）与工作台彻底关闭 `.landing-aurora`、`.landing-grid`、`.gradient-text` 彩虹渐变以及每 9 秒颜色漂移；
- 独立 `ShowcaseView`（`.app-shell.is-showcase`）保留原版三层极光与渐变标题，并继续响应「环境光效（`ambientEnabled`）」开关控制漂移启停；
- 进入/退出 `showcaseOpen` 仅切换视图渲染层，不重置 `CanvasStore` 与会话状态。

## 4. 专注无界模式（Zen Mode）与节点就地 AI 微调

- **专注无界模式**：开启时用 ref 记录进入前的 `(sidebarCollapsed, rightCollapsed)`，收起侧栏、隐藏顶栏与右侧舱，并在画布左上角提供轻量浮岛（标题、元素计数、「AI 协作」展开按钮、「退出专注」按钮）；支持 `Ctrl/Cmd+Shift+F` 切换。退出专注（或从浮岛打开 AI 协作）时无损恢复面板态。
- **就地 AI 微调气泡**：在 `SelectionToolbar` 中保留既有快捷按钮与 `selection-ask-ai`，新增 `selection-inline-ai-toggle` 按钮展开紧凑气泡面板，提供「精简文案」「扩展关联节点」「统一排版风格」3 个快捷胶囊及单行指令框，直接触发携带选中上下文的 Agent 请求（在专注模式下触发时通过 Toast 提示运行中，无需强行跳开画布）。
