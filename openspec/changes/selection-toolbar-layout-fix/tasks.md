# 任务清单：selection-toolbar-layout-fix

> 关联 Issue：#147 · 负责人：A 线工作台（`src/app/ui/SelectionToolbar.tsx` 与样式）

## 1. 复现与规格

- [x] 1.1 真机复现：实测 1440×900 / 1366×768 × 右侧面板展开 / 收起下工具条容器的可用宽度与各子项的宽度、行数，确认根因（容器只拿得到舞台一半宽度 + 子项可收缩可换行）
- [x] 1.2 创建 `selection-toolbar-layout-fix` 工件（proposal / specs / design / tasks）并通过 `openspec validate --strict`

## 2. 容器与宽度规则

- [x] 2.1 `src/app/styles/themes.css`：`.selection-toolbar-wrap` 按整个画布舞台居中（两侧各留 12px），不再只占舞台一半
- [x] 2.2 `src/app/styles/workbench.css`：`.selection-toolbar` 永不换行、可被外层最大宽度约束；`.selbar-count`、`.selbar-divider`、`.selbar-swatches`、`.selbar-swatch`、`.selbar-btn`、`.selbar-icon-btn`、`.selbar-ai-btn` 统一 `white-space: nowrap` + `flex-shrink: 0`
- [x] 2.3 `src/app/styles/themes.css`：`.selbar-inline-btn` 同样不换行、不收缩

## 3. 按优先级收纳与「更多」弹层

- [x] 3.1 新增 `src/app/ui/selectionToolbarLayout.ts`：收纳等级、等级到各组动作显示位置的映射、工具条溢出量实测
- [x] 3.2 `src/app/ui/SelectionToolbar.tsx`：每次渲染后实测溢出并逐级收纳（色板 → 排布 / 复制 / 操作日志 → 就地微调），计数、删除与「交由 AI 优化」始终内联
- [x] 3.3 `src/app/ui/SelectionToolbar.tsx`：用 `ResizeObserver` 监听画布舞台与工具条自身，尺寸变化时同帧从头重新适配并收起「更多」
- [x] 3.4 `src/app/ui/SelectionToolbar.tsx`：「更多」入口与弹层，收纳的动作保持原行为；`Esc` 收起、方向键 / `Home` / `End` 移动焦点、点击外部收起，均不触发画布快捷键
- [x] 3.5 `src/app/styles/themes.css`：弹层与入口高亮的样式，取主题令牌并带回退值，新增文字 12px
- [x] 3.6 `src/app/ui/SelectionToolbar.tsx`：程序化聚焦一律 `preventScroll`，菜单项超出弹层可视区时只滚动弹层自身，不滚动画布舞台

## 4. 测试

- [x] 4.1 node 单测 `src/app/ui/__tests__/selectionToolbarLayout.test.ts`（等级映射、逐级收纳顺序、边界取值）
- [x] 4.2 jsdom 组件级单测 `src/app/ui/__tests__/selectionToolbarCollapse.test.tsx`（空间充足 / 先收色板 / 再收次级动作 / 最窄时收就地微调 / 最高等级仍放不下 / 变宽后恢复并收起「更多」/ 监听目标 / 键盘与外部点击 / 聚焦不滚动祖先容器）
- [x] 4.3 真机 E2E `e2e/specs/f9-ux-audit/issue-147-selection-toolbar-layout.spec.ts`（标签 `@F9.5`）：两种窗口 × 面板两种状态的单选与多选、逐级收纳与「更多」里的动作（含纯键盘路径）、8 套预设下的工具条与弹层；几何断言使用舞台内容坐标
- [x] 4.4 在 `e2e/helpers/feature-matrix.ts` 的 F9 区块登记 `F9.5`

## 5. 全量校验

- [x] 5.1 门禁脚本 `gates.sh --e2e-full --port 4208` 全部 PASS（lint / format:check / typecheck / test / build / build:server / eval:mock / test:matrix / openspec / 全量 E2E）
- [x] 5.2 `npm run test:matrix` 覆盖度 100%，`openspec validate --all --strict` 通过
