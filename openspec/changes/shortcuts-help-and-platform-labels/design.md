# Design: 快捷键帮助面板、平台化文案与保存快捷键

## 1. 平台判定：三级信号，识别得出即止

- **结论**：`resolveKeyboardPlatform(signals)` 依次读 `navigator.userAgentData.platform` → `navigator.platform` → `navigator.userAgent`；某个信号识别不出（空串或未知值）就顺延到下一个，三级都识别不出按 `windows` 处理。
- **理由**：
  - `userAgentData.platform` 只在 Chromium 系存在，取值是规范化的平台名（`macOS` / `Windows` / `Linux` / `Android` / `Chrome OS`），不受 UA 字符串缩写影响，所以优先级最高；`navigator.platform`（`MacIntel` / `Win32` / `Linux x86_64`）在 Firefox 与 Safari 上是唯一可用的结构化信号；UA 字符串兜底覆盖两者都没有的情况。
  - 只有 macOS 使用 ⌘ 键位，Windows 与 Linux 的写法相同，所以「未知」归入非 macOS 即可，不需要再引入「未知平台」这一态。Android 与 Chrome OS 接的是 Ctrl 键位键盘，同样归入非 macOS；iOS / iPadOS 的外接键盘使用 ⌘，归入 macOS。
  - 只改 UA 字符串（扩展伪装）时，前两级信号不变，提示仍按物理键盘所在平台显示。
- **测试接口**：判定函数接受显式信号对象；`detectKeyboardPlatform()` 每次调用重新读取 `navigator`、不做缓存，测试里固定 `navigator.platform` / `userAgentData` 后立即生效。`userAgentData` 尚未进入 TS 的 DOM 类型库，按结构读取。

## 2. 格式化：一个函数，四处共用

- **记号**：`formatShortcut(tokens)` 的入参是若干修饰键记号（`mod` / `shift` / `alt` / `ctrl`）加一个主键或手势。`mod` 表示「主修饰键」，即 macOS 的 ⌘ 与其余平台的 Ctrl，调用方不需要知道自己处在哪个平台。
- **显示规则**：
  - 单字符主键原样大写（`v` → `V`、`?` → `?`）；其余按键取统一的显示名（`enter` → `Enter`、`esc` → `Esc`、`space` → `Space`），方向键、滚轮、点击这类不是单个字符的「键」统一给中文叫法（`方向键` / `滚轮` / `点击`），界面不各写各的。
  - 修饰键按平台约定排序，与调用方的书写顺序无关：Windows / Linux 为 Ctrl、Alt、Shift，用 `+` 连接（`Ctrl+Shift+Z`）；macOS 为 Control、Option、Shift、Command，符号连写（`⇧⌘Z`）。同一个显示名只出现一次（非 macOS 平台上 `mod` 与 `ctrl` 都是 Ctrl）。
- **悬停提示**：`withShortcutHint(text, tokens)` 统一生成「文案 (快捷键)」，保留现有 `撤销 (…)` 的括号形式，只把括号里的内容换成平台化结果。
- **替换范围**：侧栏搜索按钮（`<kbd>` 与悬停提示）、顶栏撤销 / 重做 / 专注 / 命令面板 / 缩放按钮的悬停提示、命令面板的专注模式条目、选中工具条与检查器的克隆按钮、底部工具岛的「选择 / 抓手」提示、对话输入框下方的「发送 / 换行」提示。对话输入框提示里的 `Enter` 与 `Shift+Enter` 本身不分平台，但也改为经格式化函数生成，顺带把原来的「Shift + Enter」统一成「Shift+Enter」。

## 3. 帮助面板：`ShortcutsHelp`，复用 #144 的模态守卫

- **形态**：与 `ConfirmDialog` 相同的「挂载即打开、卸载即关闭」组件，由调用方条件渲染；DOM 为 `.shortcuts-backdrop[role="presentation"] > .shortcuts-dialog[role="dialog"][aria-modal="true"][aria-labelledby]`。
- **为什么直接用 `modalGuard` 的原语而不另起一套**：
  - `aria-modal="true"` 使 `hasOpenModal()` 自动成立，画布快捷键（`CanvasView`）、撤销 / 重做（`useCanvasUndo`）、`Space` 平移与 `App` 的全局快捷键在第 1 波已统一按它守卫，面板一打开这些快捷键即被屏蔽，无需逐处改守卫。
  - `registerModalLayer(backdrop)` 把同一层的其余节点标记为 `inert`；面板渲染在 `WorkspaceShell` 里，遮罩与侧栏、工作区同为 `.app-shell` 的直接子节点，因此整个工作台（含顶栏、右侧协作舱、随后才挂载的提示）都在 `inert` 之列。
  - 没有把 `ConfirmDialog` 的焦点循环逻辑抽成公共 hook：确认弹窗正被并行的其它 issue 复用与改写，这里只按它的写法（初始焦点、`Tab` 循环、`Esc`、焦点归还、`window` 捕获阶段监听）用同一组原语实现，避免制造合并冲突。
- **键盘**：
  - 初始焦点落在带 `tabIndex={-1}` 的面板容器上，读屏软件从标题开始朗读；面板里没有需要先填的内容，也不像确认弹窗那样需要把缺省焦点放在「取消」上以避开破坏性操作。
  - `Tab` / `Shift+Tab` 用 `getTabbableElements` 实时取面板内可聚焦元素循环，焦点不在可聚焦元素上时正向到首个、反向到末个。
  - `Esc`：`preventDefault` + `stopPropagation` 后关闭，只关最上层，也不触发挂在 `window` 上的其它 `Esc` 监听（例如画布的「`Esc` 清空选中」）。
  - `?`：面板打开时再按一次 `?` 即关闭（与 `Ctrl/Cmd+K` 切换命令面板一致）。面板内没有文本输入，不会与打字冲突。
  - 事件统一在 `window` 捕获阶段监听，与焦点实际落点无关；`focusin` 兜底把被移出面板的焦点拉回。
- **焦点归还**：打开时记录 `document.activeElement`。经顶栏「?」按钮打开时归还给该按钮；按 `?` 键打开时焦点在页面主体上，经命令面板打开时原焦点元素（命令面板输入框）已随面板卸载——这两种情况都归还给调用方通过 `returnFocusTo` 指定的顶栏「?」帮助按钮。
- **鼠标**：点击遮罩空白处关闭。确认弹窗刻意不支持点遮罩关闭（避免误取消破坏性操作的确认），帮助面板没有这个顾虑。
- **层级**：`.shortcuts-backdrop` 的 `z-index` 取 `230`，与确认弹窗同级——高于设置抽屉与全局提示、低于命令面板。打开帮助时会先收起顶栏的各浮层，避免关闭帮助后顶栏菜单仍悬在那里。
- **清单的唯一来源**：三组快捷键以一张只读表定义在纯数据模块 `src/app/shortcutCatalog.ts` 里，每一条都到源码逐条核实过（见下表），核实不到的不写。按键记号经同一个 `formatShortcut` 生成，所以面板与悬停提示天然一致。
- **字号**：面板正文 14px，分组标题 13px，按键徽标与说明 12px，不引入小于 12px 的文字。

| 分组 | 操作 | 按键 | 核实位置 |
| --- | --- | --- | --- |
| 画布 | 切换到选择工具 / 抓手平移 | `V` / `H` | `App.tsx` 全局快捷键 |
| 画布 | 按住后拖拽平移视图 | `Space` | `App.tsx` `Space` 平移与舞台指针按下 |
| 画布 | 缩放视图 | `Ctrl/Cmd+滚轮` | `App.tsx` `handleStageWheel` |
| 画布 | 单击选中，加选 / 减选 | `Shift+点击` | `CanvasView.tsx` click 分支 |
| 画布 | 拖动时临时关闭吸附 | `Alt` | `CanvasView.tsx` 拖拽对齐 |
| 画布 | 全选元素 | `Ctrl/Cmd+A` | `CanvasView.tsx` 键盘快捷键 |
| 画布 | 移动 1 像素 / 10 像素 | `方向键` / `Shift+方向键` | `CanvasView.tsx` 方向键微调 |
| 画布 | 复制 / 粘贴 / 克隆 | `Ctrl/Cmd+C` / `V` / `D` | `App.tsx` 全局快捷键 |
| 画布 | 删除选中元素 | `Delete` | `CanvasView.tsx`（`Backspace` 同效） |
| 画布 | 取消选中 | `Esc` | `CanvasView.tsx` |
| 全局 | 撤销 / 重做 | `Ctrl/Cmd+Z` / `Ctrl/Cmd+Shift+Z` | `useCanvasUndo.ts` |
| 全局 | 打开命令面板 | `Ctrl/Cmd+K` | `App.tsx` 全局快捷键 |
| 全局 | 切换专注模式 | `Ctrl/Cmd+Shift+F` | `App.tsx` 全局快捷键 |
| 全局 | 保存 | `Ctrl/Cmd+S` | 本次新增 |
| 全局 | 查看快捷键 | `?` | 本次新增 |
| 对话输入 | 发送 / 换行 | `Enter` / `Shift+Enter` | `App.tsx` 格式化后经 `composerShortcutHint` 传给 `AgentPanel.tsx` 输入框 |

「对话输入」组的清单需 B 线确认：输入框内键入 `@` 提及元素、行首键入 `/` 选用技能，以及候选列表的 `↑` `↓` / `Enter` / `Tab` / `Esc` 在代码里均已实现（`contextTrigger.ts`、`ContextComposerBar.tsx`），但属于键入触发而非纯快捷键，本 change 只在报告中列出，不写进面板，避免与 B 线对「快捷键」的口径产生分歧。

## 4. `Ctrl/Cmd+S`：先拦截，再谈守卫

- **位置**：放在 `App.tsx` 全局快捷键处理函数的最前面，先于 `hasOpenModal()` 判定与「焦点是否在输入框内」判定。这样无论焦点在哪、是否有弹窗打开，浏览器的「保存网页」对话框都不会出现——它是 `keydown` 的默认行为，只要有监听器调用 `preventDefault()` 就会被取消。
- **提示**：复用 `WorkspaceShell` 既有的 `workbenchToast`（`workbench-toast`，4.5 秒后自动消失，可手动关闭），文案常量 `AUTOSAVE_TOAST_TEXT` 与设置提示的小函数集中在一处，#159 接管「保存失败的真实状态」时只需改这一处。
- **不改行为**：除 `Ctrl/Cmd+S` 外没有新增任何快捷键；现有快捷键的判定条件与处理分支一字未动，只在同一个处理函数里加了一个更靠前的分支。

## 5. 首次进入工作台的一次性提示

- **记录时机**：提示被关闭、自动消失（10 秒）或用户打开帮助面板，任一情况都写入本地偏好 `ac::app::shortcuts-hint::v1`，与仓库既有 `ac::<命名空间>::<键>::v1` 的键名风格一致。「清空所有画布」会清掉全部 `ac::` 键，之后重新进入工作台会再提示一次，符合「重新开始」的语义。
- **为什么自动消失也算看过**：issue 的要求是「一次性」提示；如果只有手动关闭才算看过，忽略它的用户每次进入都会再被提示一次，反而变成常驻打扰。顶栏的「?」按钮始终可见，提示只是引路。
- **位置与命中**：提示放在画布舞台左下角、悬浮工具岛上方的空区，不占用顶部中央的既有提示位（否则与 `Ctrl+S` 等提示叠在同一位置）；提示容器 `pointer-events: none`，只有「查看快捷键」与关闭两个按钮接收鼠标事件，提示的文字区域不会拦截对画布的点击。
- **独立的 `data-testid`**：提示使用 `shortcuts-hint-toast`，关闭按钮的无障碍名称为「关闭快捷键提示」，与既有 `workbench-toast` 及其「关闭提示」按钮区分开，既有用例对提示的断言不受影响。

## 6. 分层说明

`src/agent/panel/AgentPanel.tsx` 只负责显示输入框下方的提示文案：文案由 `src/app/App.tsx` 用 `formatShortcut` 生成后，经可选属性 `composerShortcutHint` 传入，未传时不渲染这一段，面板里不留手写兜底。面板层不引用 `src/app/shortcutLabel.ts`——`src/agent` 的产品代码只依赖 shared 接口与注入回调，依赖方向保持 app → agent 单向（review 结论：不为一处纯文案开出 agent → app 的先例）。

## 7. 测试策略

- **单测（node）**：平台判定（三级信号各自的识别、优先级、识别不出时的顺延与默认值）与格式化（两个平台的写法、排序、去重、统一按键叫法、悬停提示格式）；本地偏好的读写、值损坏与存储不可用。
- **单测（jsdom + testing-library）**：
  - `ShortcutsHelp` 组件级：清单与分组、初始焦点、`Tab` 循环、`Esc` 与 `?` 关闭、不连带触发其它 `Esc` 监听、焦点归还与回落目标、`inert` 标记与清除、遮罩点击关闭；
  - App 级：固定 `navigator.platform` 为 Windows 后整个工作台（含帮助面板）不出现 `⌘`，固定为 macOS 后出现 `⌘K`；四个位置写法一致；三个入口均可打开面板；`Ctrl+S` / `Cmd+S` 事件的 `defaultPrevented` 为真并出现提示；首次提示的出现、关闭、本地偏好写入与不再出现。
- **真机 E2E（`@F9.15`）**：Windows 视口下侧栏不出现 `⌘` 且显示 `Ctrl+K`；按 `Control+S` 后出现轻提示、页面地址不变且主框架没有发生导航、同一按键事件在派发结束后的 `defaultPrevented` 为真（探针在事件之后另起一个任务读取事件的最终状态，与监听器的注册顺序无关，并以应用未处理的 `Ctrl+G` 作对照）；帮助面板文字在浅色与深色主题下实测对比度不低于 4.5、字号不小于 12px（表体 14px）；按 `?` 打开帮助面板、`Escape` 关闭且焦点归还；面板打开期间画布快捷键不生效；首次提示关闭后刷新不再出现；并通过初始化脚本把平台信号改写为 macOS，断言界面切换为 `⌘` 键位。

- **对比度实测纠正了一处配色**：首轮真机运行测得帮助面板表头在浅色主题下白底对比度只有 3.38——表头原用的是 `--ac-dim`。改为与操作说明列相同的 `--ac-muted` 后达标，按键分隔符一并改用。
- **变异验证**：交付前逐项禁用一处实现，确认用例不是恒真断言。单测层 8 个变异全部被杀：`Ctrl+S` 不再 `preventDefault`、侧栏徽标写死 `⌘K`、帮助面板不再声明 `aria-modal`、关闭首次提示不写本地偏好、`?` 键失效、面板不登记模态层、关闭面板不归还焦点、macOS 修饰键顺序写错。真机层两轮组合变异同样被杀：「`Ctrl+S` 不再阻止 + 面板不再是模态」使 6 条用例中的 4 条失败，「所有平台都按 macOS 键位格式化 + `?` 键失效」使其中 2 条失败。
