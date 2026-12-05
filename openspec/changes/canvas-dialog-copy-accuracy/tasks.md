# 任务清单：canvas-dialog-copy-accuracy

> 关联 Issue：#152 · E2E 功能点：`F9.10`

## 1. OpenSpec 规格先行

- [x] 1.1 创建 `canvas-dialog-copy-accuracy` 工件（proposal / specs / design / tasks），`openspec validate --strict` 通过
- [x] 1.2 规格增量覆盖 issue 全部三条验收标准（`workbench-ui`）

## 2. 文案与去向规则

- [x] 2.1 新增 `src/app/canvasDialogCopy.ts`：新建画布确认弹窗正文常量；关闭画布的去向规则 `findCanvasAfterClose`（与 `doCloseCanvas` 同规则）及菜单项说明、确认弹窗去向句两个生成函数；过长标题截断
- [x] 2.2 `src/app/App.tsx`「新建画布？」确认弹窗正文改为如实描述（当前画布保留、回到首页），不再出现「会被清空」「不能撤销」
- [x] 2.3 `src/app/App.tsx`「关闭画布」菜单项说明写明关闭后切换到哪一张，只剩最后一张时才写「返回首页」
- [x] 2.4 `src/app/App.tsx`「关闭当前画布？」确认弹窗补充关闭后的去向句，与菜单项指向同一张画布

## 3. 不改动项核对

- [x] 3.1 `doNewCanvas` / `doCloseCanvas` 与 `ConfirmDialog` 零改动；四个弹窗及按钮的既有 `data-testid`、标题、按钮文案保留

## 4. 测试

- [x] 4.1 单测（纯函数）：`src/app/__tests__/canvasDialogCopy.test.ts`——去向规则、菜单项与弹窗指向一致、只剩一张的措辞、标题截断、新建画布正文不含旧措辞
- [x] 4.2 单测（App 级）：`src/app/__tests__/canvas-dialog-copy-accuracy.test.tsx`——按新文案逐字断言两处文案，并断言「文案点名的画布 = 确认后实际切到的画布」
- [x] 4.3 真机 E2E：新增 `e2e/specs/f9-ux-audit/issue-152-canvas-dialog-copy-accuracy.spec.ts`（标签 `@F9.10`，2 条用例），并在 `e2e/helpers/feature-matrix.ts` 的 F9 区块登记 `F9.10`
- [x] 4.4 变异验证：去向规则改错时 App 级单测失败；文案改回旧行为时真机 E2E 失败

## 5. 全量校验与提交

- [ ] 5.1 通过统一门禁（`lint`、`format:check`、`typecheck`、`test`、`build`、`build:server`、`eval:mock`、`test:matrix`、`openspec validate --all --strict`、全量 E2E），确认 `src/shared/` 零改动并提交
