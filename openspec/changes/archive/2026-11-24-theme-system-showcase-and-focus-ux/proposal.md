# Proposal: 8 套耐看主题系统、炫彩产品展示页、专注无界模式与节点就地 AI 微调

## 为什么做

当前前端外壳存在三层极光背景、每 9 秒色相漂移与彩虹渐变标题等“AI 概念 Demo”视觉噪点，长时间盯屏幕容易疲劳；同时画布背景、点阵与模板元素配色写死为浅色单一样式，缺少风格切换与低干扰专注创作模式，选中节点后也需转移注意力到右侧协作舱才能微调。

## 改动范围

1. **声明式 8 套耐看主题系统（4 浅 + 4 深）**：
   - 新增 `src/app/themePresets.ts` 与 `src/app/styles/themes.css`，覆盖浅色（`swiss-daylight` 2A 默认、`warm-paper` 1A、`editorial-ivory` 4A、`muji-sketch` 6A）与深色（`linear-graphite` 2B 默认、`warm-espresso` 1C、`obsidian-focus` 3C、`cyanotype-blueprint` 5B）。
   - 与现有 `system | light | dark` 三态外观正交融合：系统浅色解析为当前选定的 `lightPreset`（默认 `swiss-daylight`），系统深色解析为 `darkPreset`（默认 `linear-graphite`）。
   - 彻底去除常规落地页与工作台的彩色极光光晕、重度饱和毛玻璃与自动色相漂移。
   - 扩展 `src/canvas/renderer/`（`theme.ts`、`CanvasView.tsx`、`ElementView.tsx`）与 `src/app/templates.ts`，使画布背景、网格底纹（点阵/方格/蓝图十字/横线/纯白）以及未手改颜色的默认节点/文本/连线随当前主题联动，且 SVG/PNG 导出保持完全一致。
2. **独立「炫彩产品展示页（Showcase）」**：
   - 新增 `src/app/ui/ShowcaseView.tsx`，完整承接原版三层动态极光、网格与彩虹渐变标题，保留「环境光效」开关对其流光漂移的控制。
   - 支持 `?view=showcase` URL 参数及落地页、设置抽屉、顶栏更多菜单、`⌘K` 命令面板入口进出，且从展示页切回工作台时不丢失既有画布状态。
3. **专注无界模式（Zen Mode）**：
   - 支持点击顶栏「专注」按钮或按 `Ctrl/Cmd+Shift+F` 一键隐藏侧栏、顶栏与右侧协作舱，画布满屏呈现并仅保留轻量左上角浮岛，退出时无损恢复原有侧栏与右侧舱折叠态。
4. **选中节点「就地 AI 微调气泡」**：
   - 扩展 `src/app/ui/SelectionToolbar.tsx`，增加可展开的就地微调面板（3 个高频快捷动作胶囊 + 单行局部指令输入框），让用户选中节点后直接就地触发 AI 局部改写。

## 非目标（Non-goals）

- **不修改 `src/shared/`** 公共类型与跨端契约；
- 不破坏既有 `data-theme="light|dark"`、`settings-drawer.test.tsx` 首个 `input.settings-switch`（环境光效）及全部 36 项 E2E 用例的交互约定；
- 不对底层画布事务模型、协同协议或 Agent 工具执行层做破坏性变更。

## 关联

- GitHub Issue: `#137`
- 增量规格：`specs/workbench-ui/spec.md`
