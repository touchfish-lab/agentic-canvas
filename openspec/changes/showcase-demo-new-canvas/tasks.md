# 任务清单：showcase-demo-new-canvas

> 关联 Issue：#151 · 分支：`ux/w3-151`

## 1. 行为：加载演示总是新建画布

- [x] 1.1 `handleStartDemoFromShowcase` 改为不论当前画布是否为空，都新建名为「系统架构图演示」的画布、写入模板并打开，原画布留在「最近画布」里不变
- [x] 1.2 协同模式下写入模板前先切到演示画布自己的房间，模板事务不外泄到原画布所在的房间
- [x] 1.3 加载后请求工作台做一次「适应」（`viewportFitRequest` / `onViewportFitHandled`，复用 #146 的 `handleFitViewport`）
- [x] 1.4 加载后弹出一次全局轻提示「已新建演示画布「系统架构图演示」，原画布保持不变」

## 2. 地址栏：离开展示页时清理 `view=showcase`

- [x] 2.1 新增 `src/app/showcaseQuery.ts`：`readShowcaseFromQuery`（自 `App.tsx` 原样迁出）、`stripShowcaseViewParam`、`clearShowcaseViewParam`
- [x] 2.2 `handleEnterFromShowcase`、`handleStartDemoFromShowcase`、`onExitShowcase` 统一经 `closeShowcase` 用 `history.replaceState` 去掉 `view=showcase`

## 3. 测试

- [x] 3.1 `src/app/__tests__/showcaseQuery.test.ts`：查询串清理的参数保留与「无需改动」的返回值
- [x] 3.2 `src/app/__tests__/showcase-demo-canvas.test.tsx`：画布为空 / 非空加载演示（会话数 +1、元素数、原画布不变、轻提示一次）、四条退出路径的地址栏、继续编辑与主题按钮不改内容、加载后按内容适配、协同模式下的房间切换顺序
- [x] 3.3 新增 `@F9.9` 真机用例 `e2e/specs/f9-ux-audit/issue-151-showcase-demo-canvas.spec.ts`，并在功能点矩阵登记 `F9.9`（仅新增一行）
- [x] 3.4 确认既有 `@F2.9` / `@F9.8` / `@F9.4` 用例无需改动且照常通过

## 4. 校验

- [x] 4.1 `openspec validate showcase-demo-new-canvas --strict` 与 `openspec validate --all --strict` 通过
- [x] 4.2 统一门禁脚本（lint / format:check / typecheck / test / build / build:server / eval:mock / test:matrix / openspec / 全量 E2E）全部通过
