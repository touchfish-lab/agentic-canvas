# 任务清单：viewport-centered-element-spawn

> 关联 Issue：#145 · 负责人：A 线（画布交互 A4）

## 1. OpenSpec 规格先行

- [x] 1.1 创建 `viewport-centered-element-spawn` 工件（proposal / specs / design / tasks）并通过 `openspec validate --strict`

## 2. 取点纯函数

- [x] 2.1 新增 `src/app/elementSpawn.ts`：视口投影折算、落点级联避让、选中元素锚定、画板夹取与视图揭示平移量
- [x] 2.2 编写 node 单测 `src/app/__tests__/elementSpawn.test.ts`（视口中心反算、25%–250%、画板外夹取与揭示、连续 6 次不重叠、选中元素下方 / 右侧、撤销后位置复用、点击位置夹取、无布局兜底）

## 3. 工作台接入

- [x] 3.1 `src/app/App.tsx`：测量舞台与画板实时布局，工具条新建路径（`handleCreateText` / `handleCreateShape`）改为视口中心取点并按需平移视图
- [x] 3.2 `src/app/App.tsx`：点击与双击创建路径夹取在画板内，三个入口创建后统一进入选中态
- [x] 3.3 `src/app/App.tsx`：删除入口只提交仍然存在的选中项（新建后立即撤销再按 Delete 不再抛出未捕获异常）
- [x] 3.4 编写 jsdom 单测 `src/app/__tests__/viewport-centered-spawn.test.tsx`（选中态、Delete、Ctrl+Z、双击一致、无布局回退），并修正受默认落点变化影响的既有用例 `app.test.tsx`

## 4. 真机 E2E

- [x] 4.1 新增 `e2e/specs/f9-ux-audit/issue-145-viewport-centered-spawn.spec.ts`（标签 `@F9.3`），覆盖 7 种元素在平移 / 25% / 250% / 画板外场景下的居中与可见、连续 3 次不重叠、选中元素下方与右侧、Delete 与撤销、双击一致
- [x] 4.2 在 `e2e/helpers/feature-matrix.ts` 的 F9 区块登记 `F9.3`

## 5. 全量校验

- [x] 5.1 门禁脚本 `gates.sh --e2e-full --port 4206` 全部 PASS（lint / format:check / typecheck / test / build / build:server / eval:mock / test:matrix / openspec / 全量 E2E）
- [x] 5.2 `npm run test:matrix` 覆盖度 100%，`openspec validate --all --strict` 通过
