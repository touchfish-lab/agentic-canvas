## Why

#291 · 真机探索测试发现 6 处工作台响应式、表单排版与语义检索体验缺陷：
1. 窄屏（`<= 900px`）左侧导航被 CSS 锁死在 64px 并隐藏折叠/新建按钮与最近画布列表，底部「设置」换行。
2. 「最近画布」列表存在横向滚动条，且激活项 `...` 更多按钮默认完全透明不可见。
3. 协作房间弹窗的「复制协作链接」按钮从字中间折行，房间 ID 也发生折行。
4. `SceneEditor` 的「结论」与「备注」使用单行半宽输入框，长文案易截断。
5. 执行记录摘要中 `inspect_canvas` 等内置工具缺少中文展示名。
6. 未配置 Embeddings 时 `createHttpEmbeddingProvider` 每次检索都重复发送 `POST /api/embeddings` 触发 503 网络噪声。

## What Changes
- `src/app/App.tsx` 和 `e2e/specs/canvas-first-shell.spec.ts`：进入窄屏默认收起导航，验证浮层开合保持画布宽度。

- `src/app/styles.css`：优化 `@media (max-width: 900px)` 使未折叠侧栏可作为浮层抽屉完整展开且收起态不折行；`.recent-list` 禁止横向滚动、`.recent-name` 单行省略、激活项 `...` 保持可见；`.collab-copy-btn` / `.collab-room-label` 防折行。
- `src/app/ui/SceneEditor.tsx`：「结论」与「备注」升级为全宽多行 `TextAreaField`。
- `src/agent/panel/sessionView.ts`：`TOOL_DISPLAY_NAMES` 补齐 `inspect_canvas`、`summarize_canvas_history`、`research_brief`、`environment_image`。
- `src/agent/search/semantic.ts`：`createHttpEmbeddingProvider` 收到 501/503 未配置响应后在实例内熔断，后续请求立即降级本地检索不再重复发起失败 XHR。

## Capabilities

### Modified Capabilities
- workbench-ui: 窄屏侧栏抽屉展开、最近画布列表防溢出、协作弹窗单行按钮与场景编辑器多行字段
- element-retrieval: 向量接口未配置 501/503 时实例级熔断降级
- agent-panel: 补齐全部内置工具的中文展示名称

## Impact

- 涉及文件：`src/app/styles.css`、`src/app/ui/SceneEditor.tsx`、`src/agent/panel/sessionView.ts`、`src/agent/search/semantic.ts` 及对应回归单测。
- 不改动 `src/shared/` 公共类型。
