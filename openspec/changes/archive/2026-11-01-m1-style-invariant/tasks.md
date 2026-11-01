# m1-style-invariant:任务清单

> 关联 issue:[#20](https://github.com/touchfish-lab/agentic-canvas/issues/20) · 负责人:A 线
> 背景:审查整改 5.2(PR #19)的元素级字段完整性漏了 `style`,而渲染层对 `style` 整体解引用,缺失即白屏。

## 1. 不变量收口

- [x] 1.1 (A) `src/canvas/invariants.ts` 的 `checkStructureInvariants` 增加 `style` 校验:必须为非 null、非数组的对象,失败抛 `StoreInvariantError`;检查位置在 `position` / `size` 之后、`type` 分支之前
- [x] 1.2 (A) 更新文件头的不变量清单注释,把 `style` 纳入第 6 条「元素级字段完整性」
- [x] 1.3 (A) `src/canvas/__tests__/store.test.ts` 的「审查整改 5.2」用例组补两条用例:①缺失 / `null` / 字符串 / 数组四种 `style` 取值均被拒绝且画布保持空、`reset` 注入同样被拒;②text + shape + connector 三类 `style: {}` 正常提交且无回归

## 2. 规格补账

- [x] 2.1 (A) 新增 `openspec/changes/m1-style-invariant/specs/canvas-store/spec.md` 的「元素级字段完整性」requirement —— 把 5.2 已实现但未进规格的字段校验与本次 `style` 一并写入
- [x] 2.2 (A) design.md 记录两条边界决策:校验放写入边界而非渲染层兜底、只校验结构性完整性而把取值语义留给工具 schema

## 3. 交付

- [x] 3.1 (A) 本地门禁全绿:`npm run lint`、`npm run format:check`、`npm run typecheck`、`npm test`、`npm run build`
- [x] 3.2 (A) `openspec validate m1-style-invariant` 通过
- [x] 3.3 (A) PR 关联 issue #20,CI 全绿,交由 B / C 至少一人 review(PR #21 已合并)
