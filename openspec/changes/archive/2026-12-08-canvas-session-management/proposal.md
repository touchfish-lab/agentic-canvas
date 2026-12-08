# Proposal: 最近画布列表的日常管理——删除 / 复制 / 重命名入口与时间信息，命名唯一

## 为什么做

2026-12-05 产品体验巡查（`main@8b50119`，Mock 模式）发现，多画布场景下「最近画布」列表（`src/app/ui/Sidebar.tsx`）只能切换，缺少日常管理能力：

- **不能删除或复制单个画布。** 列表项只有一个点击动作（`onClick={() => onSwitchCanvas(id)}`），没有悬停菜单；删除只能从顶栏「更多画布操作 → 关闭画布」进入，列表里唯一的删除类按钮是「清空所有画布」。复制画布的功能不存在。
- **没有时间与预览。** 列表项只显示标题和「当前」或「N 项」；会话里存了 `updatedAt`（`src/app/canvasSessions.ts`）却从未展示，排序是插入顺序。画布多了以后找不到最近在改的那一张。
- **自动命名会重复。** 新建时命名为 `未命名画布 ${会话数 + 1}`（`src/app/App.tsx`）。有「未命名画布」「未命名画布 2」时删掉前一个，再新建得到的还是「未命名画布 2」，列表里出现两个同名画布。
- **重命名入口看不出来。** 重命名是单击顶栏标题（仅有 `title="点击重命名画布"` 提示），标题外观上没有任何可编辑的暗示；左侧列表里不能重命名。重命名只改会话标题，画布文档内的 `title` 不变，导出的 JSON 内容里仍是旧名字。

目标：列表能完成画布的日常管理，命名唯一，更新时间可见，重命名入口可发现。

## 改动范围

1. **最近画布列表项**（`src/app/ui/Sidebar.tsx`）：
   - 悬停 / 聚焦时出现的「更多」按钮打开菜单，提供「重命名 / 复制 / 删除」三项，`data-testid` 分别为 `recent-canvas-menu-button`、`recent-canvas-menu`、`recent-canvas-rename`、`recent-canvas-duplicate`、`recent-canvas-delete`；
   - 列表项显示相对更新时间（「刚刚」「3 分钟前」「昨天」等），标题栏悬停显示完整时间；
   - 列表按更新时间由新到旧展示（顺序由调用方传入）；画布较多时列表自身滚动，当前画布自动滚回可见范围；
   - 菜单内「重命名」就地编辑；菜单支持方向键 / Home / End 移动，Esc 收起并把焦点还给「更多」按钮。
2. **画布会话辅助函数**（`src/app/canvasSessions.ts`）：新增 `nextUntitledCanvasTitle`、`nextCopyTitle`、`sortCanvasSessionsByRecency`、`renameCanvasSession`、`duplicateCanvasSession`、`copyCanvasAgentSession`、`withDocumentTitle`、`formatCanvasUpdatedTime`、`formatCanvasUpdatedClock`。
3. **应用层**（`src/app/App.tsx`）：
   - 新建画布命名取列表中第一个未被占用的名称，删除 / 新建任意组合后不再重名；
   - 列表菜单「删除」复用公共确认弹窗 `src/app/ui/ConfirmDialog.tsx`（`src/app/canvasDialogCopy.ts` 新增 `describeDeleteCanvasDestination` 说明删除后去向），确认后该画布从列表消失，删的不是当前画布时其它画布不受影响，删的是当前画布时切到剩余画布里的第一个、最后一张才回首页；
   - 列表菜单「复制」复制文档（连同全部元素）与归因事务流并新建会话，副本名为「原名 副本」，对话记录一并复制，复制后切换到副本；
   - 顶栏标题旁新增常驻编辑图标与可见提示，重命名同时写入会话标题与画布文档 `title`，导出的 JSON 内容与显示一致；
   - 关闭 / 删除后的去向统一按「剩余画布里的第一个」（更新时间倒序）取值，文案与实际行为一致。
4. **测试**：
   - 单测：`src/app/__tests__/canvasSessions.test.ts`（命名去重（含删 1 新 1）、列表排序、复制会话数据一致性、重命名写入文档 `title`、相对时间）、`src/app/__tests__/sidebar-canvas-list.test.tsx`（列表项界面行为）；
   - 同步受「按更新时间倒序」影响的既有用例（`src/app/__tests__/app.test.tsx` 三处、`e2e/specs/f9-ux-audit/issue-152-canvas-dialog-copy-accuracy.spec.ts`）；
   - 真机 E2E：`e2e/specs/f9-ux-audit/issue-154-canvas-session-management.spec.ts`（标签 `@F9.12`，4 条用例），并在 `e2e/helpers/feature-matrix.ts` 的 F9 区块登记 `F9.12`。

## 非目标（Non-goals）

- 不做文件夹、标签、收藏。
- 不做服务端同步与回收站。
- 不改确认弹窗的焦点与键盘行为（见 #144），只复用该公共组件。
- 不改左侧主导航的落点与高亮（见 #155），只在其结构上改列表项。
- 不修改 `src/shared/` 公共契约；不改全站既有小字号（由另一条 issue 统一治理），只保证本次新增文字不小于 12px。

## 关联

- GitHub Issue: #154
- 增量规格：`specs/workbench-ui/spec.md`（挂到 `workbench-ui` capability）
- E2E 功能点：`F9.12`
- 复用：`src/app/ui/ConfirmDialog.tsx`（#144）、`src/app/canvasDialogCopy.ts`（#152）、`AppToast` / `onNotify` 轻提示（#161）
