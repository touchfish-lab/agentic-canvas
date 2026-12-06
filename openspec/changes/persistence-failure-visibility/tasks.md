# 任务清单：persistence-failure-visibility

> 关联 Issue：#159 · E2E 功能点：`F9.17`

## 1. OpenSpec 规格先行

- [x] 1.1 创建 `persistence-failure-visibility` 工件（proposal / specs / design / tasks），`openspec validate --strict` 通过
- [x] 1.2 规格增量覆盖 issue 全部五条验收标准（`canvas-store` 的写入上报需求 + `workbench-ui` 的五条需求）

## 2. 三处写入带回成败结果

- [x] 2.1 `src/canvas/persistence.ts`：写入结果类型与失败分类；装配应用存储时包住后端，取回被 shared 适配器吞掉的异常；写入后回读核对、内容未变不重复写；自动保存把成败交给回调（`src/shared/` 零改动）
- [x] 2.2 `src/app/canvasSessions.ts`：会话列表写入返回成败
- [x] 2.3 `src/app/canvasPromptQueue.ts`：待发送队列写入返回成败，读取在存储不可访问时安全回落
- [x] 2.4 单测：三处写入在会抛错的 `Storage` 替身上返回失败且不抛异常（`persistence.test.ts`、`canvasSessions.test.ts`、`canvasPromptQueue.test.ts`）

## 3. 保存状态与界面

- [x] 3.1 新增 `src/app/saveStatus.ts`：三通道结果汇合点（已保存 / 保存中 / 保存失败 / 当前不会保存，严重者优先，跃迁只提示一次）与全部界面文案
- [x] 3.2 `App.tsx`：三处写入的结果并入保存状态，顶栏经 `useSyncExternalStore` 读取
- [x] 3.3 `App.tsx`：顶栏显示真实保存状态，失败时给出原因与「重试」「导出备份」；失败与恢复复用全局两态轻提示
- [x] 3.4 `App.tsx`：有未写入本机的改动且存不进去时注册 `beforeunload` 离开确认
- [x] 3.5 `App.tsx` 与 `src/canvas/persistence.ts`：`localStorage` 访问即抛错时用内存后端顶替，应用照常可用并持续提示「当前不会保存」
- [x] 3.6 `App.tsx`：`Ctrl+S` 的提示跟随真实保存状态（保存失败时先重试再如实播报）
- [x] 3.7 `src/app/styles/workbench.css`：失败状态整行 12px 并换警示色，两个入口的样式，窄屏下保持可见
- [x] 3.8 单测：保存状态汇合点与文案（`saveStatus.test.ts`）；App 级顶栏状态文字、重试与导出备份、离开确认、本地存储不可用、`Ctrl+S`（`save-failure-visibility.test.tsx`）

## 4. 真机 E2E

- [x] 4.1 新增 `e2e/specs/f9-ux-audit/issue-159-save-failure-visibility.spec.ts`（标签 `@F9.17`，六条用例：保存失败与两个入口、重试恢复后刷新仍在、数据不丢与离开确认、`Ctrl+S`、本地存储不可用、真实配额耗尽、字号与对比度）
- [x] 4.2 在 `e2e/helpers/feature-matrix.ts` 的 F9 区块登记 `F9.17`

## 5. 全量校验

- [ ] 5.1 通过统一门禁（`lint`、`format:check`、`typecheck`、`test`、`build`、`build:server`、`eval:mock`、`test:matrix`、`openspec validate --all --strict`、全量 E2E），确认 `src/shared/` 零改动
