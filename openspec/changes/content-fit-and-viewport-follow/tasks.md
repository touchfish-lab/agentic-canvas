# 任务清单：content-fit-and-viewport-follow

> 关联 Issue：#146 · 负责人：A 线（视口与画布外壳）+ B 线（仅 Mock 追加策略一处）

## 1. OpenSpec 规格先行

- [x] 1.1 创建 `content-fit-and-viewport-follow` 工件（proposal / specs / design / tasks），每条验收标准都有对应 Scenario，并通过 `openspec validate content-fit-and-viewport-follow --strict`

## 2. 几何纯函数

- [x] 2.1 新增 `src/app/viewportFit.ts`：安全区（避让小地图）、按内容适配、视图跟随、定位居中、滚轮平移范围、元素包围盒
- [x] 2.2 node 单测 `src/app/__tests__/viewportFit.test.ts`（27 条）：给定元素包围盒与视口尺寸断言缩放与平移，覆盖空画布、画板内元素、超出下 / 右边缘、缩放上下限、小地图避让、最小平移、放不下时缩小居中、定位居中超过原夹取、滚轮范围随内容放大

## 3. 工作台接入

- [x] 3.1 `src/app/App.tsx`：`handleFitViewport` 按内容适配（无元素或元素都在画板内时与原先一致）；内容适配态随舞台尺寸重算，用户主动缩放 / 平移后退出且不跳动；「适应」按钮高亮条件与提示同步
- [x] 3.2 `src/app/App.tsx`：Agent 一轮执行结束且本轮新增元素不在视野内时视图跟随；按住指针或正在输入时延迟到操作结束；无新增元素或本来可见时不动
- [x] 3.3 `src/app/App.tsx`：定位居中改为居中到安全区并去掉 ±700 / ±500 固定夹取；滚轮平移范围在保底 ±800 / ±600 之上随内容放大；布局测量抽成 `measureStageLayout` 供各处共用
- [x] 3.4 `src/app/styles.css`：工作台画板不再裁剪画板外内容，只把画布底色与底纹裁成圆角（截图核对圆角与画板外内容渲染）

## 4. Mock 追加生成的边界策略

- [x] 4.1 `src/agent/runtime/mock-planner.ts`：`computeNextVerticalBaseY` 明确允许超出画板（不夹取），并增加「一组内容不骑跨画板下边缘」规则；导出供单测直接调用
- [x] 4.2 node 单测 `src/agent/runtime/__tests__/mock-planner-append-boundary.test.ts`（8 条）：画板将满时整组放得下 / 会横跨 / 已满 / 既有内容已在画板外 / 画板高度可传入，以及经真实 harness 连续 3 轮的落点
- [x] 4.3 `npm run eval:mock` 36/36 通过，评测基线不回归

## 5. 工作台级与真机测试

- [x] 5.1 App 级 jsdom 单测 `src/app/__tests__/viewport-follow-and-content-fit.test.tsx`（10 条）：连续 4 轮跟随的平移量、无新增元素不动、手工新建与拖动不跳变、正在输入 / 按住指针时延迟、「适应」四种情形与舞台尺寸重算、滚轮范围、执行记录引用定位
- [x] 5.2 真机 E2E `e2e/specs/f9-ux-audit/issue-146-content-fit-and-follow.spec.ts`（标签 `@F9.4`，7 条），并在 `e2e/helpers/feature-matrix.ts` 的 F9 区块登记 `F9.4`（仅新增一条）

## 6. 全量校验

- [x] 6.1 门禁脚本 `gates.sh --e2e-full --port 4205` 全部 PASS（lint / format:check / typecheck / test / build / build:server / eval:mock / test:matrix / openspec / 全量 E2E）：PASS=10 FAIL=0，vitest 896 条、Playwright 74 条
- [x] 6.2 `npm run test:matrix` 覆盖度 100%（48/48），`openspec validate --all --strict` 通过（44 项）
