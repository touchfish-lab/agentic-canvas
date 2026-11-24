## ADDED Requirements

### Requirement: 8 套声明式耐看主题系统与画布默认渲染联动

应用必须（MUST）提供 8 套去噪耐看的声明式外观主题预设——4 套浅色（`swiss-daylight` 2A 默认、`warm-paper` 1A、`editorial-ivory` 4A、`muji-sketch` 6A）与 4 套深色（`linear-graphite` 2B 默认、`warm-espresso` 1C、`obsidian-focus` 3C、`cyanotype-blueprint` 5B），并与既有 `system / light / dark` 三态外观正交融合：系统浅色解析为当前选定的浅色预设（默认 `swiss-daylight`），系统深色解析为当前选定的深色预设（默认 `linear-graphite`）；普通落地页与工作台必须（MUST）移除彩色极光光晕、重度毛玻璃与自动色相漂移，且画布背景、底纹与未显式覆盖颜色的默认元素渲染必须（MUST）随当前生效主题联动并持久化。

#### Scenario: 系统浅深色默认映射为 2A 与 2B 并在切换预设后联动画布与持久化

- **WHEN** 系统处于浅色或深色偏好打开应用，并在设置抽屉或顶栏主题选择器切换至 `warm-paper` 或 `cyanotype-blueprint`
- **THEN** 默认状态分别解析为 `data-preset="swiss-daylight"`（浅色）与 `data-preset="linear-graphite"`（深色）；切换预设后根节点 `data-preset`、`data-theme` 与画布 SVG 背景及默认节点配色同步更新，刷新页面后仍保持所选预设

### Requirement: 独立炫彩产品展示页（Showcase）

应用必须（MUST）将原有的三层动态极光、网格与彩虹渐变标题保留为独立的炫彩产品展示页（`ShowcaseView`），支持通过 `?view=showcase` URL 参数、落地页入口、顶栏「更多」菜单及全局命令面板进入或退出；设置抽屉中的「环境光效」开关必须（MUST）控制展示页极光配色的动态漂移，且从展示页进出工作台不得丢失既有画布内容。

#### Scenario: 进入炫彩展示页体验极光动效并带选定主题无损进入工作台

- **WHEN** 用户通过界面入口或 `?view=showcase` 打开炫彩展示页并点击某一主题预览卡片进入工作台
- **THEN** 展示页呈现三层极光背景与渐变标题（受「环境光效」开关控制），点击主题进入工作台后切换至对应主题且保留既有画布元素

### Requirement: 专注无界模式与选中节点就地 AI 微调

工作台必须（MUST）提供专注无界模式（Zen Mode），支持通过顶栏按钮、`⌘K` 命令面板或 `Ctrl/Cmd+Shift+F` 一键隐藏侧栏、顶栏与右侧协作舱以最大化画布，并在退出时无损恢复先前面板状态；同时选中工具条（`SelectionToolbar`）必须（MUST）支持展开节点就地 AI 微调气泡，提供高频快捷优化胶囊与单行局部指令输入框直接向 Agent 发起局部改写。

#### Scenario: 一键进入专注无界模式并在节点旁就地发起 AI 微调

- **WHEN** 用户在工作台启用专注无界模式，选中画布节点并展开就地 AI 微调气泡提交局部指令，随后退出专注模式
- **THEN** 专注模式下四周固定面板隐藏且仅显示轻量浮岛，提交局部指令后触发 Agent 执行改写，退出专注模式后恢复原有的侧栏与右侧协作舱展开状态
