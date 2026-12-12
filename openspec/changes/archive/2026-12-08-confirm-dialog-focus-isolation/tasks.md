# 任务清单：confirm-dialog-focus-isolation

> 关联 Issue：#144 · 负责人：`SummerOneTwo` · E2E 功能点：`F9.2`

## 1. OpenSpec 规格先行

- [x] 1.1 创建 `confirm-dialog-focus-isolation` 工件（proposal / specs / design / tasks），`openspec validate --strict` 通过
- [x] 1.2 规格增量覆盖 issue 全部五条验收标准（`workbench-ui` / `canvas-interactions` / `canvas-undo`）

## 2. 模态守卫与公共确认弹窗组件

- [x] 2.1 新增 `src/canvas/interactions/modalGuard.ts`：`hasOpenModal()`（不依赖焦点位置）与模态层栈（同层节点 `inert` 标记 / 恢复）
- [x] 2.2 新增 `src/app/ui/ConfirmDialog.tsx`：初始焦点落在「取消」、`Tab` / `Shift+Tab` 弹窗内循环、`Esc` 关闭且不执行动作、关闭后焦点归还、登记模态层

## 3. 工作台接入与快捷键守卫

- [x] 3.1 `src/app/App.tsx` 四处弹窗改用 `ConfirmDialog`，保留既有 `data-testid` 与按钮文案，并为四个弹窗及取消 / 确认按钮补 `data-testid`
- [x] 3.2 「关闭画布」弹窗关闭后焦点归还给「更多画布操作」按钮，「新建画布」弹窗经命令面板打开时归还给命令面板入口按钮
- [x] 3.3 `App.tsx`（`Space` 平移、全局快捷键）、`src/canvas/renderer/CanvasView.tsx`、`src/app/useCanvasUndo.ts` 的键盘守卫改为「存在打开的模态弹窗即跳过」，命令面板自身打开时 `Ctrl/Cmd+K` 仍可关闭它
- [x] 3.4 `src/app/styles.css` 中 `.confirm-backdrop` 层级提升到设置抽屉之上；给设置抽屉传入引用稳定的关闭回调，避免确认弹窗关闭后被抢走焦点

## 4. 测试与全量校验

- [x] 4.1 单测：`modalGuard` 与 `ConfirmDialog` 组件级用例（焦点循环、`Esc`、焦点归还、`inert` 标记与恢复、叠加与 StrictMode）
- [x] 4.2 单测：App 级用例——弹窗打开时对 `document` 与 `body` 派发 `keydown`（Delete、Ctrl+Z 等）断言 store 文档与撤销栈不变；按 Esc 关闭且回调未执行；焦点归还；四个弹窗逐一覆盖；设置抽屉叠加与关闭后快捷键恢复
- [x] 4.3 真机 E2E：新增 `e2e/specs/f9-ux-audit/issue-144-confirm-dialog-focus-isolation.spec.ts`（标签 `@F9.2`，4 条用例），并在 `e2e/helpers/feature-matrix.ts` 的 F9 区块登记 `F9.2`
- [x] 4.4 通过统一门禁（`lint`、`format:check`、`typecheck`、`test`、`build`、`build:server`、`eval:mock`、`test:matrix`、`openspec validate --all --strict`、全量 E2E），确认 `src/shared/` 零改动并提交
