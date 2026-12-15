## Why
#327  修复批删确认弹窗与右侧提示空间错位、代码粘贴换行塌陷与缺少代码文件上传、新会话默认回退 Mock 及「来源」命名歧义
## What Changes
文本只由本地文件选择器读取并限长。批准操作共用原回调，显式模型偏好优先。
## Capabilities
### New Capabilities
- workbench-composer:  修复批删确认弹窗与右侧提示空间错位、代码粘贴换行塌陷与缺少代码文件上传、新会话默认回退 Mock 及「来源」命名歧义
## Impact


- 要新增或修改的文件 / 模块 / 接口：
  - `src/agent/panel/AgentPanel.tsx`、`src/agent/panel/CanvasCommandBar.tsx`、`src/app/ui/ConfirmDialog.tsx`、`src/app/App.tsx`：
    - 当存在待审批的批量删除操作（`pendingApproval !== null`）且右侧抽屉处于展开态时，在右侧抽屉输入区正上方同步渲染内联审批确认卡（与画布确认条共享状态，任意一处批准/拒绝即同步关闭），让 `请先在上方确认卡片中批准或拒绝待执行改动…` 名副其实；
    - 优化纯删连线文案：当待删非连线元素数为 `0`、待删连线数为 `M > 0` 时，文案显示 `将删除 M 条连线`，不再出现 `将删除 0 个元素 · 级联 M 条连线`；
  - `src/agent/panel/ContextComposerBar.tsx`、`src/agent/panel/AgentPanel.tsx`、`src/agent/panel/CanvasCommandBar.tsx`、`src/agent/panel/MarkdownText.tsx`、`src/app/styles/`：
    - `+` 添加上下文菜单新增「附加代码 / 文本文件」入口（支持 `.ts/.tsx/.js/.jsx/.py/.go/.rs/.java/.md/.txt/.json/.yaml/.sql` 等纯文本读取并作为文件名胶囊挂入本轮上下文，带单文件体积/字符数上限提示），同时将原画布导入文案明确为 `导入画布文档 / 复现包（仅画布 .json）`；
    - 修复用户消息气泡 CSS（`white-space: pre-wrap` / 识别围栏代码块）保留原始换行与缩进，并对超过 `10` 行或 `600` 字符的用户长消息/代码默认折叠展示前 6 行 + `展开全部（共 N 行）` 按钮；
    - 修复右栏 Markdown：保留单换行换行效果（启用 breaks 或规范列表渲染）、代码块/ASCII 树加 `overflow-x: auto` 不裁切右缘、Markdown 表格允许合理横向滚动或按 token 断行避免把 `maxTurnDurationMs` 劈成 3 段；精简流式输入框占位文案使其在默认抽屉宽度下单行完整展示无 `送）` 孤字折行；
  - `src/app/modePreference.ts`、`src/app/App.tsx`：
    - 区分「用户从未设置偏好（`raw === null`）」与「用户显式选择了 `mock`（`raw === 'mock'`）」：当 `raw === null` 且服务端 `/api/settings/providers` 返回已配置可用真实供应商时，自动激活 `real` 模式（不影响无服务端配置时回退 Mock 及单测/E2E 确定性）；
  - `src/app/ui/WorkspaceTopbar.tsx`、`src/agent/panel/ExecutionLog.tsx`、`src/agent/panel/ComposerControls.tsx`：
    - 将顶栏 `[data-testid="attribution-toggle-btn"]` 可见文案由 `来源` 更名为 `归属`（同步更新 `aria-label`/`title` 说明「按操作者归属染色与统计」，不改 `data-testid` 兼容既有测试）；
    - 在输入区/工具栏提供清晰的联网搜索就绪标识（当服务端已配置搜索时显示轻量「可联网」徽标/提示），并在调用 `web_search` / `research_web` 时于流式状态条实时透出搜索关键词（如 `正在联网搜索：2026 LOL S16 赛程…`）。
  - 对应单测与测试快照更新：`src/agent/panel/__tests__/`、`src/app/__tests__/`（注意同步检查依赖 `来源` 文案或默认 Mock 断言的既有单测/E2E）。
- 明确不做（non-goals）：
  - 不改动 `src/shared/` 公共类型；
  - 不新增服务端任意读取本机磁盘目录的权限（代码附件仍由用户通过浏览器标准文件选择器主动选取，严守安全边界）。

