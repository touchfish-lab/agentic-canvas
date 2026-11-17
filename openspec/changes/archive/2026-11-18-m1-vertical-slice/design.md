# M1 设计:最小垂直切片

## Context

M0 交付了接口契约:工具协议(`src/tools/`:protocol/registry/temp-id/transaction)、CI 门禁;PR #4(成员 A)交付数据模型、事务流、headless store 骨架(评审中发现 `nextHlcRemote` 单调性缺陷,修复后合并即为 M0 任务 6.2 达成)。B 线 Runtime 接口(M0 任务 4.1~4.3)尚未落地,本 change 将其吸收为 B 线第一组任务。

M1 的唯一目标:把「Mock 指令 → 工具调用 → store 写入 → 画布渲染 → 面板记录」打成一条真实可跑的垂直链路。接口冻结的成败在此首次接受检验。

## Goals / Non-Goals

**Goals:**

- 首工具 `create_elements` 端到端可用(含 CI 集成测试),打穿三条线的交界面。
- 画布最小可见:SVG 渲染三类元素、用户能创建元素(同为事务路径)、刷新后可恢复。
- Mock Agent 与对话面板骨架可用,无网络可开发。
- B 线 Runtime 接口定义进 shared,M0 agent-runtime 规格的可替换性约束落地。

**Non-Goals:**

- 真实模型接入、供应商切换(M2)。
- 完整画布交互:框选、拖拽、缩放、文本编辑、级联删除交互(M2;数据模型级联删除已在 store 层具备)。
- 撤销、diff、操作日志展示(M2/M3);协同(M2/M3)。
- 上下文构建、检索、确认/预览交互(M2)。

## Decisions

**M1-A · 只走 Mock 链路。** 真实模型接入是 M2 的独立 change;M1 的端到端用 Mock 脚本驱动,验收链路的「工具执行 → store → 渲染 → 面板」部分,不含模型推理质量。

**M1-B · Runtime 接口落 `src/shared/`。** 依据 m0-foundation agent-runtime 规格(接口定义必须位于 shared);修正本组 PR #6 接口草案中「放 `src/agent/runtime/types.ts`」的位置建议,草案其余形状仍有效,由 B 评审采纳。shared 改动按协作规则走三人同意 + 小 PR:Runtime 接口 PR 单独提出、单独评审合并,不与实现混杂。

**M1-C · `create_elements` 执行流程(注册表内部)。**

```
registry.execute(call, ctx)
  → ① schema 结构校验(ajv 或等价 JSON Schema 校验器,见 M1-E)
  → ② 语义校验:tempId 合法性(tmp- 前缀、批内可解析)、连线引用存在性、
       文本非空、坐标有限、无重复 ID
  → ③ 为新元素分配真实 ID,经 ctx.tempIds 绑定(tempId → realId)
  → ④ 构造单条 AttributedTransaction(origin 'agent',操作数组 = N 个 create)
  → ⑤ ctx.store.apply(tx);store 侧结构不变量为最终防线
  → ⑥ 组装 ToolExecutionSuccess{ affectedIds, transaction }
```

dry-run 走 ①~④,产出 PlannedChanges 后即返回,不执行 ⑤⑥;两路径共享同一校验实现,禁止旁路。

**M1-D · 校验错误即 tool result。** ①②的失败映射为 `invalid_params`(附 JSON Pointer),未知工具名映射 `unknown_tool`;由调用方(Runtime/面板)回传模型并写入执行历史。错误结构复用 M0 协议的 `ToolExecutionFailure`,不新增错误通道。

**M1-E · schema 校验器选型:ajv。** 理由:JSON Schema 2020-12 标准实现,边界行为成熟;自研子集校验器易在 multipleOf/格式等细节上出错,校验器 bug 会以「模型自纠死循环」形式在 M2 爆发。属于课题允许的基础能力,交付文档中如实说明三方使用。若收敛会反对新增依赖,降级方案为手写子集校验器(仅 object/array/string/number/enum/required),在 tasks 中留为备选任务。

**M1-F · 渲染:Zustand 订阅 + 原生 SVG。** 渲染层只读 store 快照与瞬态,不写状态;用户创建入口(工具栏/双击)构造 `origin: 'user'` 事务。connector `auto` 锚点按收敛会议题 3 的 bbox 求交实现(几何函数进 shared geometry,A 主笔)。M1 不做视口变换(平移/缩放),固定坐标系。

**M1-G · 持久化:StorageAdapter 抽象 + localStorage 默认实现。** 读写经适配器接口,选型若在收敛会变更为 IndexedDB,仅替换适配器实现(议题 2 输入)。损坏兜底:解析失败或版本不可识别 → 空画布 + 提示。

**M1-H · 前置依赖与顺序。** M1 各线开工以 m0-foundation 归档(或至少 PR #4 合并 + HLC 修复)为前提;B 线 Runtime 接口 PR 先行(shared 小 PR),Mock 实现与面板随后;C 线 registry 不阻塞,基于已合入的 store 类型开发,联调期对接。

## Risks / Trade-offs

- [接口冻结后发现形状缺口] → M0 工件仍可修订(小 PR);修订与实现的理由记录进 change,收敛会追认。
- [ajv 引入依赖] → 见 M1-E 降级方案;决策点带进收敛会。
- [三线联调集中在里程碑末] → 端到端用例先以「内存 store + Mock 脚本」形式存在,C 线先行自测,联调时替换真实 store 断言。
- [HLC 缺陷修复拖延] → 阻塞 M0 归档与 M1 验收(LWW 依赖);已在 PR #4 评审中给出修复方向,若两日内未修,C 线可代提修复 PR(征得 A 同意)。

## Migration Plan

绿地增量,无迁移。M0 的 `src/tools/transaction.ts` re-export 结构在 M1 保持;若 shared 类型有字段修订,随 M1 的 shared 小 PR 一并说明。

## Open Questions

- 收敛会议题 2(存储选型):影响 M1-G 的默认实现选择。
- 收敛会议题 3(锚点 auto 算法):影响 M1-F 的 connector 渲染实现;建议 bbox 求交。
- ajv 依赖(议题 4 附加确认):三人同意即引入,否则走降级方案。
