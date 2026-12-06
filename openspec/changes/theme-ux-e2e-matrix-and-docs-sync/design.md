# Design: 40 项 E2E 功能追踪矩阵扩展与项目文档/演示指南同步

## 1. 新增 4 项 E2E 功能矩阵设计与真机验证策略

所有新增用例直接针对独立 Node 生产宿主（`build/server/server/index.js`）运行在真实 Playwright Chromium 中，复用现有稳定 `data-testid` 契约：

- **`F2.8`（8 套声明式主题预设切换、极性记忆、画布底色与 SVG 导出联动及刷新持久化）**：
  - 验证浅色默认 `swiss-daylight`（2A）与深色默认 `linear-graphite`（2B）；
  - 在设置抽屉切至 `warm-paper`（1A），校验 `data-preset="warm-paper"` 与画布背景 `[data-role="canvas-background"]` 填充色一致；
  - 通过顶栏色板弹窗 `theme-preset-btn` 切至深色 `cyanotype-blueprint`（5B），校验画布背景色、极性记忆切换（`theme-toggle-btn` 往返恢复各自记忆的预设）、真实 SVG 导出内容包含蓝图画布背景色，以及刷新浏览器后持久化恢复。
- **`F2.9`（独立炫彩展示页 Showcase 入口、主题卡片直达与往返保留画布）**：
  - 访问 `/?view=showcase` 校验 `showcase-page`、三层 `.landing-aurora` 与 `.gradient-text`；
  - 从展示页选择 `obsidian-focus` 主题卡片进入工作台，校验主题切换生效；
  - 使用模板生成画布元素后，经顶栏更多菜单 `canvas-more-btn` → `open-showcase-menu-item` 重开 Showcase，再点击 `showcase-enter-workspace` 返回工作台，校验画布元素数量完整保留。
- **`F2.10`（专注无界模式 Zen Mode 按钮/快捷键切换与面板态无损恢复）**：
  - 验证展开态右侧舱进入/退出 Zen Mode 后精准恢复展开；
  - 验证先折叠右侧舱后通过 `Control+Shift+F` 进入/退出 Zen Mode，退出后仍保持折叠态；
  - 验证在 Zen Mode 中点击 HUD 的 `zen-open-agent-btn` 会退出专注并直接展开右侧协作舱。
- **`F4.8`（选中节点浮动工具条就地 AI 微调气泡提交与响应）**：
  - 创建模板流程图并点击选中一个图形节点，打开 `selection-toolbar` → `selection-inline-ai-toggle` 展开 `selection-inline-ai-panel`；
  - 输入局部微调指令并点击 `selection-inline-ai-submit`，校验气泡关闭、指令直达右侧 AI 协作流并收到 Agent 完成响应。

## 2. 文档与演示脚本同步策略

- 保持各文档口径严格单源一致：
  - 真机 E2E 功能追踪矩阵：**40/40（100%）**；
  - 无头 AI 评测：**36 题 Golden / 108 题抗饱和扰动**；
  - 定向变异探针：**8/8（100%）击杀**；
  - 外观主题与交互：**8 套声明式主题预设（默认 2A/2B）+ 独立 Showcase 展示页 + 专注无界模式 + 节点就地 AI 微调**。
- 在 `docs/M4-ACCEPTANCE-AND-DEMO.md` 中保留既有课题六项验收标准核查与三幕主线，将应用内热配供应商密钥、Showcase 展示页与主题切换、专注模式与就地 AI 微调、实时 Steering、批量删除自动保护自然融入彩排步骤。
