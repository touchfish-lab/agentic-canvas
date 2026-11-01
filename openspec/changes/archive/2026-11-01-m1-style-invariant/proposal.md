# Proposal

## Why

M1 的元素级字段完整性不变量(审查整改 5.2,合入 PR #19)漏掉了 `style`。`style` 在数据模型里是必填字段(`src/shared/element.ts:81`),渲染层三处 `ElementView.tsx:34` / `:76` / `:168` 都直接 `const style = element.style` 后解引用,不做兜底。

因此任何来源漏传 `style` 的元素都能通过 store 校验入库,再在渲染阶段抛 `TypeError` 导致整块画布白屏 —— 与 5.2 整改的目标("由恢复链路以空画布兜底,而不是流入渲染层后因 undefined 算术崩溃白屏")正好相反。缺陷在 review PR #12 时用真实 store + 真实 `CanvasView` 探针复现(C 线 `create_elements` 的 `buildElementPayload` 只产出 `style?`,text 元素落库后 `style` 为 undefined,渲染抛 `TypeError: Cannot read properties of undefined (reading 'textAlign')`)。

同时,5.2 的元素级字段完整性**至今只存在于代码注释与测试里,没有进规格**:`openspec/changes/m0-foundation/specs/canvas-store/spec.md` 的「结构不变量检查」只要求"元素引用必须存在、connector 两端必须有效"。本 change 一并把这个规格欠账补上。

## What Changes

- `src/canvas/invariants.ts`:`checkStructureInvariants` 增加 `style` 校验 —— 必须是非 null、非数组的对象;违者抛 `StoreInvariantError`,整笔事务回滚。
- `src/canvas/__tests__/store.test.ts`:在「审查整改 5.2」用例组内补 `style` 缺失/非对象的拒绝用例,以及合法 `style: {}` 无回归的断言。
- 规格:新增 `canvas-store` 的「元素级字段完整性」requirement,把 5.2 已实现的 `position` / `size` / `text` / `shapeKind` / 锚点校验与本次的 `style` 一起写进规格。

不涉及渲染层、数据模型类型与工具协议的任何形状变更。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `canvas-store`:新增(ADDED)requirement「元素级字段完整性」——元素在写入边界必须通过 `position` / `size` / `text` / `shapeKind` / `style` / 连线锚点的运行时校验;违反时拒绝事务并整体回滚,MUST NOT 让损坏数据流入渲染层。

## Impact

- 代码:`src/canvas/invariants.ts`(+12 行左右)、`src/canvas/__tests__/store.test.ts`(+40 行左右)。无接口变更、无新依赖。
- 行为变化:此前能入库的"缺 `style`"元素现在会被拒绝。A 线自身的用户创建路径(`src/canvas/interactions/userTransactions.ts`)与持久化恢复路径均始终写入 `style`,不受影响;C 线 `create_elements` 需产出 `style`(已在 PR #12 review 中提出,由 C 线跟进)。
- 测试:`npm test` 基线 112 用例,预期 +2。
- 风险:低。校验只在既有的不变量收口处追加一条,失败路径复用现成的 `StoreInvariantError` → 事务回滚 → 持久化恢复以空画布兜底。
