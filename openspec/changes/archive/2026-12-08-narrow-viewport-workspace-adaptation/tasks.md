# 任务清单：narrow-viewport-workspace-adaptation

> 关联 Issue：#153 · 负责人：A 线工作台（`src/app/App.tsx` 外壳布局与样式）

## 1. 复现与规格

- [x] 1.1 真机复现：实测 1024 / 1100 / 1180 / 1181 / 1200 / 1279 / 1280 / 1366 / 1440 / 1920 宽下顶栏各控件包围盒、右侧面板宽度、画布舞台宽度与缩放读数，确认三个问题的根因（样式整组隐藏、面板固定占位、自动缩放只有 10% 保底）
- [x] 1.2 创建 `narrow-viewport-workspace-adaptation` 工件（proposal / specs / design / tasks）并通过 `openspec validate --strict`

## 2. 窄窗口判定与右侧面板默认态

- [x] 2.1 新增 `src/app/viewportLayout.ts`：窄窗口阈值 1280、视口宽度判定（无布局信息时按宽窗口）、折叠态三态取值、可读缩放下限与恢复按钮判定
- [x] 2.2 新增 `src/app/useNarrowViewport.ts`：首次渲染前同步读出，监听 `resize` 跨过阈值才更新
- [x] 2.3 `src/app/App.tsx`：右侧面板折叠态改为「用户选择 ?? 窄窗口」，面板开关 / 面板内收起 / 各入口展开都记为用户选择，专注模式退出时写回进入前的折叠态

## 3. 顶栏收纳与「更多画布操作」

- [x] 3.1 `src/app/App.tsx`：窄窗口下不再渲染体检 / 导出 / 协同 / 专注四个带文字的按钮，撤销 / 重做保留；顶栏与右侧面板共用同一个窄窗口判定
- [x] 3.2 `src/app/App.tsx`：新增浮层挂点组件，窄窗口下体检 / 导出 / 协同浮层挂到「更多画布操作」按钮下方
- [x] 3.3 `src/app/App.tsx`：「更多画布操作」窄窗口下新增体检 / 导出 / 协同 / 专注四个条目；命令面板新增协同命令
- [x] 3.4 `src/app/styles.css`、`themes.css`、`workbench.css`：移除按 1180px 整组隐藏顶栏按钮的规则（只保留全屏对话视图「打开画布」的原规则），删除不再可达的「专注」文字隐藏规则，文档标题过长时以省略号收起，新增菜单条目样式（12px、主题令牌）

## 4. 自动缩放可读下限

- [x] 4.1 `src/app/viewportFit.ts`：`fitArtboardScale` 新增可选 `minScale` 参数（默认仍为 0.1）
- [x] 4.2 `src/app/App.tsx`：`useCanvasScale` 的自动适配不低于 50%
- [x] 4.3 `src/app/App.tsx`：缩放读数低于 50% 时缩放条出现「恢复可读缩放」按钮，点击回到自动适配缩放（平移归零、退出内容适配态）

## 5. 测试

- [x] 5.1 node 单测 `src/app/__tests__/viewportLayout.test.ts`（阈值边界、无布局信息、三态取值、下限与恢复按钮判定）与 `fitArtboardScale` 的 `minScale` 用例
- [x] 5.2 jsdom 组件级单测 `src/app/__tests__/narrow-viewport-adaptation.test.tsx`（窄窗口默认收起与默认态跟随、用户选择不被改写、菜单四个入口、命令面板协同命令、恢复按钮、宽窗口行为不变）
- [x] 5.3 真机 E2E `e2e/specs/f9-ux-audit/issue-153-narrow-viewport-adaptation.spec.ts`（标签 `@F9.11`）：1024×768 首次进入、1279 / 1280 边界、四种宽度的顶栏几何、窗口缩放前后的面板状态、缩放读数与恢复按钮
- [x] 5.4 既有 E2E 的必要同步：`e2e/helpers/workbench.ts` 的进入就绪信号兼容窄窗口默认收起；`issue-147-selection-toolbar-layout.spec.ts` 两条在窄窗口下进入的用例显式展开右侧面板
- [x] 5.5 在 `e2e/helpers/feature-matrix.ts` 的 F9 区块登记 `F9.11`

## 6. 全量校验

- [x] 6.1 门禁脚本 `gates.sh --e2e-full --port 4206` 全部 PASS（lint / format:check / typecheck / test / build / build:server / eval:mock / test:matrix / openspec / 全量 E2E）
- [x] 6.2 `npm run test:matrix` 覆盖度 100%，`openspec validate --all --strict` 通过
