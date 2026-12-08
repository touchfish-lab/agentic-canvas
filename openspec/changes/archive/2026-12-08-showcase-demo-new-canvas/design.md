# Design: 展示页演示画布与地址栏清理

## 1. 演示画布如何新建：新建会话 + 一条用户事务

- **结论**：`handleStartDemoFromShowcase` 先 `createCanvasSession('系统架构图演示')` 并切换会话指针，再 `store.reset(session.document)`，最后把模板以一条 `buildUserCreateTransaction` 写入（与修复前「画布为空时」的写入方式相同）。
- **理由**：
  - 模板作为一条用户事务进入历史，可以整批撤回，操作日志与归因里都有记录——与修复前的演示、模板按钮（`template-*`）一致；
  - 原画布的文档与事务流留在它自己的会话里（store 的订阅按当前会话指针写回），全程不经手原画布，天然满足「原画布不受影响」；
  - 没有选择「直接构造带元素的文档再 reset」：那样模板不会留下事务记录，归因角标与操作日志都会与修复前的演示不一致，且与既有的模板写入路径分叉。
- **顺序**：先切换 `activeIdRef` 与会话列表，再 `store.reset` / `applyTransaction`——与 `switchCanvas` / `doNewCanvas` 的约定一致，避免 reset 事件把文档写回原画布。
- **协同模式下先切房间再写入**：事务是即时广播的（`CanvasCollabClient` 订阅 `transaction_applied` 后立刻发出），而房间切换原本发生在渲染之后的 effect 里。若沿用那个时机，模板事务会先发到原画布所在的房间，原画布的协作者会凭空多出一组模板元素。所以在写入模板前先调用 `collabClientRef.current?.setRoom(sharedRoomParam ?? session.id)`；地址指定了共享房间（`?room=`）时房间不随画布变化，这一步等于不变。
- **对话与输入状态**：当前画布尚未发送的指令（`canvasPrompts`）留在原画布名下，初始指令与提及选择清空，并递增 `conversationKey`，演示画布拿到一个干净的对话。
- **画布名称**：常量 `SHOWCASE_DEMO_CANVAS_TITLE`——展示页目前只提供系统架构图这一种演示。

## 2. 加载后如何「适应」：App 记请求，工作台挂载后执行

- **结论**：App 用 `viewportFitRequest`（序号）记下「加载后要适应一次」，`WorkspaceShell` 挂载后在 effect 里调用既有的 `handleFitViewport`，处理完经 `onViewportFitHandled` 销掉请求。
- **理由**：
  - 展示页打开期间 `WorkspaceShell` 没有挂载，`handleFitViewport` 是它的内部函数（依赖舞台 DOM 与 `contentBox`），App 层无法直接调用；
  - 不另写适配逻辑：#146 的 `handleFitViewport` 已处理「元素都在画板内时与按画板适配一致、超出时按画板 ∪ 内容适配并进入内容适配态」，直接复用；
  - 用 effect + `requestAnimationFrame`：挂载后的下一帧舞台已完成布局；布局未就绪时逐帧重试，超过 30 帧（约半秒）放弃——请求不会滞留到之后突然生效；
  - 请求处理后立即销掉：之后用户再打开展示页并返回（工作台重新挂载）不会被旧请求再适配一次，保持「往返不丢画布」的既有体验。
- 当前模板的元素都在画板内，「适应」的结果与刚进入工作区时的默认视图相同；单元测试把模板平移到画板之外，才能验证这一次「适应」确实执行了。

## 3. 轻提示

- 用 #161 的全局轻提示（`setAppToast` → `app-global-toast`，`role="status"`），文案：`已新建演示画布「系统架构图演示」，原画布保持不变`。
- 提示出现在工作台里（展示页此时已卸载），所以文案与触发都在 `App.tsx`；`ShowcaseView.tsx` 无需改动。issue 把它列在范围内，但按钮的行为与文案都没有变（按钮文案「加载系统架构图演示 →」由 #150 锁定）。
- 只提示一次：写入同一个 `appToast` 状态，没有再次触发的路径。

## 4. 地址栏清理

- `history.replaceState` 而不是 `pushState`：离开展示页不应新增历史记录；路径、锚点与其余参数（如协同房间号 `room`）保持不变。
- 只在查询串里的 `view`（去空白后）等于 `showcase` 时才改写；其它取值的 `view` 保留；没有该参数时不动地址栏。
- 纯函数 `stripShowcaseViewParam(search)` 负责计算，便于单测；`clearShowcaseViewParam()` 负责与 `history` 交互，并用 try/catch 兜底：个别嵌入环境不允许改写地址，此时不应阻断「离开展示页」。
- 读取（`readShowcaseFromQuery`，自 `App.tsx` 原样迁出）与清理放在同一模块 `src/app/showcaseQuery.ts`：二者是同一个地址参数的一进一出，判定口径必须一致。
- 三条退出路径统一经 `closeShowcase()`，避免以后新增出口时漏掉。

## 5. 测试取舍

- jsdom 没有布局：App 级用例「按内容适配」沿用 #146 用例的做法给舞台与画板装上布局；并通过对 `../templates` 做部分 mock 把模板平移到画板之外（仅该用例开启）。
- 协同模式没有服务端：用假的 `WebSocket` 记录客户端发出的每一帧，断言加入房间的顺序与模板事务的目标房间。
- 真机 E2E 按 #146 的做法断言行为结果：元素数量、「最近画布」列表的条目与元素数、地址栏的实际取值、刷新后的页面、节点包围盒与命中测试，以及「加载后的视图」与「点『适应』后的视图」一致。
- issue 写的是「扩展 @F2.9」；按本波任务约定改为新增独立的 `@F9.9` 规格文件，`@F2.9` 原样保留。

## 6. 已知边界（不在本次范围）

- 地址指定了共享房间（`?room=`）时，画布会话与协同房间是两套维度：房间不随画布切换，演示模板事务仍会广播到共享房间，远端同步快照到达时房间的事务也会合并进当前画布。这与既有「新建画布」在共享房间下的行为一致，本次不改动。
