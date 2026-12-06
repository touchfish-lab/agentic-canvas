# Proposal: 自动保存失败可见、可恢复

## 为什么做

画布数据只存在浏览器 `localStorage` 里，三处写入失败都被静默忽略：

- **画布文档**：`src/shared/persistence.ts` 的 `setRawItem` 在写入抛错时只留一句「容错」注释；
- **会话列表**：`src/app/canvasSessions.ts` 的 `saveCanvasSessions` 把异常整个吞掉；
- **待发送队列**：`src/app/canvasPromptQueue.ts` 的 `saveCanvasPromptQueue` 同样吞掉。

而顶栏的「已自动保存」是一段写死的静态文字。全部画布（每个最多 200 条事务记录）序列化成一个 JSON 存在同一个键里，画布一多或元素一多就容易碰到配额；隐私模式下 `localStorage` 可能直接不可用。一旦写入失败，界面上仍然写着「已自动保存」，用户刷新后数据就没了，中间没有任何提示。

目标：保存失败必须可见、可恢复，不能让用户在「以为已保存」的状态下丢数据。

## 改动范围

1. **三处写入带回成败结果**（`src/canvas/persistence.ts`、`src/app/canvasSessions.ts`、`src/app/canvasPromptQueue.ts`）：写入函数返回成败与原因，任何异常都不向外抛；`src/shared/persistence.ts` 的导出签名不动，被 shared 适配器吞掉的异常在 `src/canvas/persistence.ts` 装配层取回，并在写入后回读核对。
2. **保存状态汇合点 `src/app/saveStatus.ts`（新增）**：把三处写入的结果汇成「已保存 / 保存中 / 保存失败 / 当前不会保存」，并集中顶栏文字、悬停提示与轻提示文案。
3. **顶栏真实保存状态（`src/app/App.tsx`）**：保存失败时显示原因，并提供「重试」「导出备份」两个入口；失败期间注册 `beforeunload` 离开确认；保存出问题时复用既有的全局两态轻提示（`app-global-toast`）。
4. **本地存储整体不可用时的兜底**：`window.localStorage` 访问即抛错时用内存后端顶替，应用照常可用，并持续提示「当前不会保存」。
5. **`Ctrl+S` 的提示跟随真实状态**：保存正常时沿用 #157 的「画布已自动保存」，保存失败时先重试再如实播报。
6. **测试**：vitest 单测（三处写入失败路径、保存状态汇合点、App 级顶栏状态）+ 六条 `@F9.17` 真机 E2E，并在 `e2e/helpers/feature-matrix.ts` 登记 `F9.17`。

## 非目标（Non-goals）

- 不迁移到 IndexedDB 或服务端存储；
- 不修改 `src/shared/` 下的公共契约与导出签名；
- 不治理全站既有的小于 12px 的文字，但新增与改动的界面文字不小于 12px；
- 不改各处本地偏好（主题、模式、归因开关等）的写入方式：它们本来就有容错，且不属于画布数据；
- 设置抽屉里的「本地存储占用」是 issue 的可选项，本 change 不做（理由见 design 第 9 节）。

## 关联

- GitHub Issue: `#159`
- 增量规格：`specs/canvas-store/spec.md`、`specs/workbench-ui/spec.md`
- E2E 功能点：`F9.17`
- 前置关系：#157 拦截了 `Ctrl+S` 并把「保存失败时的真实状态提示」留给本 change 接管；#161 的全局两态轻提示在本 change 中复用
