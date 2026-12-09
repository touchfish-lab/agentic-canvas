## ADDED Requirements

### Requirement: 画布即主界面冷启动与最近画布恢复
应用启动时 MUST 直接渲染画布工作台，不再存在独立首页 `LandingHero` 或 `is-landing` 落地态分支；本地无画布会话时 MUST 自动新建一张空白画布，本地已有多张画布时 MUST 打开 `updatedAt` 最近更新的那一张。关闭或删除最后一张画布时 MUST 原地换上一张新的空白画布，不再跳转回首页。

#### Scenario: 清空本地存储冷启动直接看到画布
- **WHEN** 用户在空 `localStorage` 下打开应用首页 `/`
- **THEN** 首屏直接呈现画布工作台（`.canvas-stage` 与画布 `<svg>` 可见），DOM 中不存在 `main.landing` 或 `.app-shell.is-landing` 节点

#### Scenario: 多画布冷启动打开最近更新的一张
- **WHEN** 本地已存储多张画布且更新时间不同，用户重新打开应用
- **THEN** 顶栏标题与画布舞台展示的是 `updatedAt` 最新的那张画布

#### Scenario: 关闭最后一张画布后换上空白画布并停留在工作台
- **WHEN** 当前仅剩一张画布，用户点击「更多 → 关闭画布」并确认
- **THEN** 菜单与弹窗写明将换上空白画布，确认后删除原画布及其对话记录并原地打开新的空白画布

### Requirement: WorkbenchShell 外壳与悬浮插槽契约
工作台布局 MUST 由独立组件 `WorkbenchShell` 承载，并以 props 暴露 `commandBar`、`changeReceipt`、`healthCapsule`、`drawer` 四个可选插槽；任意插槽未传入（`undefined` / `null` / `false`）时 MUST NOT 渲染对应的包裹容器或占位 DOM。

#### Scenario: 未传入可选插槽时不渲染占位 DOM
- **WHEN** `WorkbenchShell` 仅传入 `topbar`、`stage` 且 `drawerOpen` 为 `false`
- **THEN** DOM 中不存在 `.workbench-slot` 或各插槽的 `data-testid` 容器，抽屉节点不被渲染

### Requirement: 「对话与审计」浮层抽屉不挤压画布且跨刷新记忆
右侧协作舱 MUST 降级为默认收起的「对话与审计」抽屉，以浮层形式覆盖在画布右侧；展开与收起前后画布 `<svg>` 的宽高 MUST 保持不变。用户的展开/收起选择 MUST 持久化到本地存储并在刷新后保持，不受窗口宽度变化改写，进入/退出专注无界模式 MUST NOT 改写该持久化偏好。

#### Scenario: 展开与收起抽屉不改变画布 SVG 尺寸且刷新保持记忆
- **WHEN** 用户冷启动进入画布，点击顶栏抽屉开关展开「对话与审计」抽屉、刷新页面、再收起抽屉并刷新页面
- **THEN** 初始抽屉收起；展开与收起前后画布 `<svg>` 的 `boundingBox` 宽高不变；两次刷新后抽屉均保持刷新前的展开/收起状态

#### Scenario: 窗口在窄与宽之间缩放不改写抽屉展开状态
- **WHEN** 用户在 `1024×768` 下展开抽屉，随后把窗口放宽到 `1920×1080` 再缩回 `1024×768`
- **THEN** 整个过程中抽屉保持展开并停在「AI 协作」标签，开关的 `aria-pressed` 始终为 `true`

### Requirement: 顶栏精简与侧栏收敛画布导入入口
顶栏 MUST 保留画布名、归因透镜开关（`attribution-toggle-btn`）、协同与抽屉开关等高频入口，将导出、主题与外观、专注模式统一收敛进「更多画布操作」菜单；左侧栏 MUST 收敛新建、切换、重命名、删除画布及「导入画布文件」入口，且窄窗口（`< 960px`）下抽屉展开与收起均不得出现横向溢出。

#### Scenario: 侧栏导入画布文件与窄屏不溢出
- **WHEN** 用户在侧栏通过「导入画布文件」选择合法 `.json` 画布文件，并在 `900×700` 视口下开合抽屉
- **THEN** 导入的画布内容与标题立即载入当前舞台；`900×700` 视口下抽屉收起与展开时 `document.documentElement.scrollWidth <= window.innerWidth`

## REMOVED Requirements

### Requirement: 起始页空白画布入口唯一且输入框内加号仅表示添加上下文
**Reason**: 画布即主界面重构（`#191`）移除了独立起始页 `LandingHero`，应用启动直接进入画布工作台，该起始页需求不再适用。
**Migration**: 直接进入空白画布即可开始创作；导入画布文件与设置入口收敛至左侧栏。

### Requirement: 起始页在 Mock 模式下说明离线演示及其限制
**Reason**: 画布即主界面重构（`#191`）移除了独立起始页 `LandingHero`，起始页上的离线演示说明不再适用。
**Migration**: 顶栏模式胶囊展示 `Mock` 并点击直达设置抽屉配置真实模型；就地微调与 Mock 规划器回复的离线演示说明保持不变。

### Requirement: 工作台单一主 AI 入口与可折叠右侧协作舱
**Reason**: 原要求规定宽窗口（`>= 1280px`）默认展开右侧协作舱；`#191` 将右侧协作舱重构为全部视口下默认收起的浮层「对话与审计」抽屉。
**Migration**: 由新增需求「「对话与审计」浮层抽屉不挤压画布且跨刷新记忆」替代。

### Requirement: 窄窗口下右侧面板默认收起且画布保持可读视野
**Reason**: 原要求按 `1280px` 阈值切换右侧面板默认展开/收起态；`#191` 改为所有视口均默认收起且以浮层覆盖不挤压画布。
**Migration**: 由新增需求「「对话与审计」浮层抽屉不挤压画布且跨刷新记忆」替代。
