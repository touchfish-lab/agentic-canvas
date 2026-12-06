# 任务清单：canvas-session-management

> 关联 Issue：#154 · 负责人：`SummerOneTwo` · E2E 功能点：`F9.12`

## 1. OpenSpec 规格先行

- [x] 1.1 创建 `canvas-session-management` 工件（proposal / specs / design / tasks + `.openspec.yaml`），`openspec validate canvas-session-management --strict` 通过
- [x] 1.2 规格增量（`workbench-ui`）覆盖 issue 全部六条验收标准：悬停菜单的删除 / 复制 / 重命名、复制得到「原名 副本」并切换、相对时间与排序、命名去重、顶栏编辑入口与导出标题一致、20 画布可滚动且当前项可见

## 2. 画布会话辅助函数（`src/app/canvasSessions.ts`）

- [x] 2.1 `nextUntitledCanvasTitle` / `nextCopyTitle`：按名称占用集合取第一个空位（含副本「原名 副本 N」）
- [x] 2.2 `sortCanvasSessionsByRecency`：按更新时间倒序、稳定排序、只读派生
- [x] 2.3 `renameCanvasSession`：重命名会话与文档 `title`，拒绝空名与重名；`withDocumentTitle` 兜底覆盖文档标题
- [x] 2.4 `duplicateCanvasSession`：深拷贝文档与事务流、文档标题盖成副本名称
- [x] 2.5 `copyCanvasAgentSession`：按画布标识复制已落盘的对话记录
- [x] 2.6 `formatCanvasUpdatedTime` / `formatCanvasUpdatedClock`：相对时间与完整时间

## 3. 最近画布列表（`src/app/ui/Sidebar.tsx`、样式）

- [x] 3.1 列表项两行信息（名称 + 状态 / 相对时间），按传入顺序（更新时间倒序）展示
- [x] 3.2 悬停 / 聚焦出现的「更多」按钮与操作菜单（重命名 / 复制 / 删除），`recent-canvas-menu-button` / `recent-canvas-menu` / `recent-canvas-rename` / `recent-canvas-duplicate` / `recent-canvas-delete`
- [x] 3.3 菜单内就地重命名输入框（`recent-canvas-rename-input`），回车提交、Esc 取消、输入法组词中的回车不提交
- [x] 3.4 菜单键盘导航（方向键 / Home / End）、Esc 与点击外部收起、收起后焦点归还「更多」按钮
- [x] 3.5 列表自身滚动（`.recent-list`）+ `activeItemRef` 把当前画布滚回可见范围；菜单挂在列表外按条目定位

## 4. 应用层接线（`src/app/App.tsx`、`src/app/canvasDialogCopy.ts`）

- [x] 4.1 首页与工作台两处列表：按更新时间倒序传入、透传重命名 / 复制 / 删除回调与 `updatedAt`
- [x] 4.2 新建画布命名走 `nextUntitledCanvasTitle`
- [x] 4.3 列表菜单「删除」复用 `ConfirmDialog`，确认后按现有「关闭画布」规则处理当前 / 非当前画布与最后一张；`describeDeleteCanvasDestination` 说明去向
- [x] 4.4 列表菜单「复制」复制文档、元素与对话记录并切换到副本，复用 `AppToast` 反馈
- [x] 4.5 顶栏标题旁常驻编辑图标与悬停提示，重命名同时写入文档 `title`；导出 JSON / 复现包用 `withDocumentTitle` 兜底

## 5. 测试与全量校验

- [x] 5.1 单测 `src/app/__tests__/canvasSessions.test.ts`：命名去重（删 1 新 1 + 随机删除 / 新建序列）、列表排序、复制会话数据一致性（文档 / 元素 / 事务流 / 对话记录）、重命名写入文档 `title`、相对时间
- [x] 5.2 单测 `src/app/__tests__/sidebar-canvas-list.test.tsx`：列表项展示、菜单三项、就地重命名、菜单交互与键盘
- [x] 5.3 同步受「按更新时间倒序」影响的既有用例：`app.test.tsx` 三处、`issue-152-canvas-dialog-copy-accuracy.spec.ts`
- [x] 5.4 真机 E2E：新增 `e2e/specs/f9-ux-audit/issue-154-canvas-session-management.spec.ts`（标签 `@F9.12`，4 条用例），并在 `e2e/helpers/feature-matrix.ts` 的 F9 区块登记 `F9.12`
- [x] 5.5 统一门禁全部通过：`lint`、`format:check`、`typecheck`、`test`、`build`、`build:server`、`eval:mock`、`test:matrix`、`openspec validate --all --strict`、全量 Playwright E2E；确认 `src/shared/` 零改动

---

备注（供集成时决定，不在本 change 范围内）：列表菜单的删除与顶栏「更多画布操作 → 关闭画布」是同一行为（删除当前画布）的两个入口，文案分别由 `describeDeleteCanvasDestination` 与 `describeCloseCanvasDestination` 生成，去向规则一致。若后续希望合并为单一入口，可在此处收敛。
