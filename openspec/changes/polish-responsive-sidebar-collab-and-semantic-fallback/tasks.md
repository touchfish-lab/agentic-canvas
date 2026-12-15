## 1. 工作台响应式与表单打磨 (#291)

- [x] 1.1 `src/app/styles.css` 修复窄屏侧栏抽屉展开、最近画布防横向滚动与激活项 `...` 可见、协作弹窗按钮与房间 ID 防折行
- [x] 1.2 `src/app/ui/SceneEditor.tsx` 将「结论」与「备注」升级为全宽 `TextAreaField`

## 2. 工具中文名与向量 503 熔断 (#291)

- [x] 2.1 `src/agent/panel/sessionView.ts` 补齐 `inspect_canvas`、`summarize_canvas_history`、`research_brief`、`environment_image` 中文名
- [x] 2.2 `src/agent/search/semantic.ts` 实现 501/503 实例级熔断降级，补充单测并全量通过本地校验

## 3. 窄屏导航回归 (#291)

- [x] 3.1 隔离窄屏导航状态，固定工作区网格列，补齐开合与跨断点 E2E
