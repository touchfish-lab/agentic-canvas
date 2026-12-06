# 任务清单：dark-theme-contrast-parity

> 关联 Issue：#143

## 1. OpenSpec 规格先行

- [x] 1.1 创建 `dark-theme-contrast-parity` 工件（proposal / specs / design / tasks）并通过 `openspec validate --strict`

## 2. 深色作用域基础变量与遗留组件对齐

- [x] 2.1 `themes.css` 新增深色作用域：遗留基础色变量映射到预设语义变量（每个映射带回退值），状态色成对改写
- [x] 2.2 深色作用域下的头像、起始页确认弹窗、起始页模型模式下拉改为消费预设变量
- [x] 2.3 深色作用域下执行记录的工具名、影响摘要、入参摘要与元素标签（静态与悬停）改为消费预设变量
- [x] 2.4 修复前后全页可见文字审计对比：无新增低对比度项、无变差项，4 套浅色预设数值逐项一致

## 3. Mock 标题随画布主题

- [x] 3.1 `mock-planner.ts` 标题文本元素去掉写死的 `#1d232b`（仅改该处样式）

## 4. 测试与全量校验

- [x] 4.1 单元测试：深色作用域映射契约与令牌组合对比度（`dark-theme-contrast-parity.test.ts`）、Mock 标题不写死文字色与渲染回退（`mock-planner-title-color.test.tsx`）
- [x] 4.2 真机 E2E `@F9.1`（`issue-143-dark-contrast.spec.ts`，8 套预设 × 起始页 / 工作区实测对比度）并在功能矩阵登记 `F9.1`
- [x] 4.3 通过统一门禁：lint、format:check、typecheck、test、build、build:server、eval:mock、test:matrix、openspec validate --all --strict、全量 Playwright E2E
