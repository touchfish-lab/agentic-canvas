# M0 与 M1 阶段全面审查问题清单

> 审查背景：依据 gstack review 流程与多专门领域子代理审查，对最近合并的 PR #6（M0 收敛会材料与接口草案）、PR #8（M1 垂直切片变更提案）、相关 issues（#5、#7）以及现有代码库开展全面核查。
> 原则：本报告仅做问题说明与整改方案规划，不包含对业务代码或已合入规格的修改。

---

## 一、任务清单与项目文档同步问题

### 1.1 任务 1.5 的目标在组织当前套餐下不可达
- 涉及位置：`openspec/changes/m0-foundation/tasks.md:9`
- 严重级别：INFORMATIONAL(条目已移除,目标改由评审纪律承载)
- 现状描述：任务 1.5（main 分支保护：要求 PR 与至少一人 approve）在当前条件下无法完成。核实结果：仓库属于组织 `touchfish-lab`,组织套餐为 GitHub Free,该套餐对私有仓库不提供分支保护功能;成员个人账户的 GitHub Pro 不参与判定,分支保护按仓库所有者的套餐生效。`gh api repos/touchfish-lab/agentic-canvas/branches/main/protection` 返回 403(原文为让升级 GitHub Pro 或转为 public),当前令牌对该仓库含 `admin` 权限,与令牌权限无关。因此该功能既不能在仓库设置中配置,也不能由脚本配置。
- 整改方案：条目从 `m0-foundation` 任务清单移除,原位记录原因;现状核实、三条候选路线(组织升级到 GitHub Team / 仓库转为 public / 仓库迁移到个人账户)与选定后的配置步骤写入 [issue #15](https://github.com/touchfish-lab/agentic-canvas/issues/15);`docs/M0-CONVERGENCE.md` 议题 4、`.github/workflows/ci.yml` 头注释、`docs/TEAM_PLAN.md` 协作规则中的相应表述同步改为如实描述。

### 1.2 成员 B 任务 4.1~4.3 遗留与移交说明缺失
- 涉及位置：`openspec/changes/m0-foundation/tasks.md:26-28`
- 严重级别：CRITICAL
- 现状描述：任务 4.1、4.2、4.3（成员 B 负责的 Agent Runtime 接口定义、实现注册与脚本化驱动约定）在 M0 阶段未完成交付，清单中仅保留未勾选状态，缺少移交至 M1 阶段的正式说明。
- 整改方案：在任务 4.1~4.3 后补充说明，注明该部分接口已转移至 `openspec/changes/m1-vertical-slice/tasks.md` 任务 3.1 实施。

### 1.3 任务 6.1、6.2 与 6.3 状态未同步
- 涉及位置：`openspec/changes/m0-foundation/tasks.md:40-42`
- 严重级别：CRITICAL
- 现状描述：任务 6.1（收敛会）、6.2（PR 合并）与 6.3（M1 proposal）仍处于未勾选状态。实际 PR #2 与 PR #4 已合入 main 分支，任务 6.2 实际已达成；PR #8 已将 M1 proposal 合入 main 分支，任务 6.3 实际已达成。
- 整改方案：将任务 6.2 与 6.3 标记为勾选状态 `[x]`，分别注明关联的 PR #2、PR #4 与 PR #8；任务 6.1 待定案记录补充后标记为 `[x]`。

### 1.4 M1 任务清单中任务 5.1 与 5.2 状态未勾选
- 涉及位置：`openspec/changes/m1-vertical-slice/tasks.md:36-37`
- 严重级别：CRITICAL
- 现状描述：任务 5.1（HLC 单调性修正与 D14 规范同步）与任务 5.2（StorageAdapter 持久化抽象与命名空间持久化服务）已经在 PR #4 中实施并通过单测验证，但在 M1 任务清单中仍显示为未完成状态 `- [ ]`。
- 整改方案：将 M1 任务 5.1 与 5.2 标记为勾选状态 `[x]`，并注明已随 PR #4 合入 main。
- 整改状态：5.2 已随 PR #19 勾选；5.1 已随 PR #19 补勾（df722e2，经核实 `nextHlcRemote` 实现与 D14 算法文本一致且单测覆盖单调性，修复实际已随 PR #4 合入）。

### 1.5 收敛会决策确认表中的成员确认列仍为空
- 涉及位置：`docs/M0-CONVERGENCE.md:14-24`
- 严重级别：CRITICAL
- 现状描述：第一部分 D8~D18 决策表的行含义是「两条线以上共同确认」，成员 A 与成员 B 两列全部留空，只有 C 一列打了同意标记，该表尚不足以作为接口冻结的完成凭据。文中代码位置与议题 1~4 的定案文本已由 PR #14 与后续改动同步完成。
- 整改方案：第二次收敛会前补齐成员 A 与成员 B 的确认列，或将异步同意记录回写该表；议题定案结果回写 design.md 与 TEAM_PLAN 后，任务 6.1 才能勾选。

### 1.6 接口草案保留陈旧状态且与现有实现存在命名分歧
- 涉及位置：`docs/M0-INTERFACE-DRAFTS.md:13-114`
- 严重级别：CRITICAL
- 现状描述：文档依然标注“待 A PR”，未说明该草案已被 PR #4 的正式实现取代；且文档中的定义（如 `ElementBase`、`shape`、`ReadonlyMap`）与现有实现（`BaseElement`、`shapeKind`、`Record`）存在大量命名分歧。
- 整改方案：在第一部分与汇总表中添加说明，注明草案已被 PR #4 取代，正式实现参见 `src/shared/element.ts`、`src/shared/store.ts` 与 `src/canvas/store.ts`。

### 1.7 M1 设计文档包含过期的时钟阻塞陈述与未决标记
- 涉及位置：`openspec/changes/m1-vertical-slice/design.md:5, 54, 61, 67-72`
- 严重级别：CRITICAL
- 现状描述：第 61 行声称“若两日内未修，C 线可代提修复 PR”，未同步 PR #4 已修复的事实；Open Questions 章节未同步收敛会定案结果。
- 整改方案：清除关于延期代提 PR 的陈述，更新 Open Questions 章节为明确结论（存储选型确定为 localStorage，连线端点确定为方案 b 包围盒求交，引入 ajv 依赖校验工具参数）。

---

## 二、架构设计与工具接口匹配问题

### 2.1 ToolStorePort 缺乏只读查询接口
- 涉及位置：`src/tools/registry.ts:18-24`
- 严重级别：CRITICAL
- 现状描述：`ToolStorePort` 仅暴露 `apply` 写入方法，未提供只读查询方法（如 `getDocument` 或 `getSnapshot`）。工具层在执行 `execute` 校验与 `dryRun` 预计算时无法检查两端连线元素是否存在或 ID 是否重复。
- 整改方案：为 `ToolStorePort` 扩充 `getDocument(): CanvasDocument` 查询方法。

### 2.2 ToolStorePort.apply 丢弃受影响元素列表
- 涉及位置：`src/tools/registry.ts:23`
- 严重级别：CRITICAL
- 现状描述：`ToolStorePort.apply` 返回值仅包含 `{ transactionId: string }`，丢失了 store 返回的 `affectedIds` 数组。
- 整改方案：调整 `ToolStorePort.apply` 返回类型为 `{ transactionId: string; affectedIds: readonly string[] }`，与 `src/shared/store.ts` 的 `TransactionApplyResult` 保持一致。

### 2.3 dryRun 执行污染临时标识符映射上下文
- 涉及位置：`src/tools/temp-id.ts:60-62`
- 严重级别：CRITICAL
- 现状描述：`dryRun` 执行时将临时标识符预分配映射写入了共享的 `TempIdMapper` 实例，导致后续正式执行该批次时触发重复分配异常。
- 整改方案：在 `TempIdMapper` 中引入子作用域机制（`createChildScope`），`dryRun` 仅在临时作用域中运算，避免污染主执行上下文。

### 2.4 工具入参规范与数据模型字段冲突
- 涉及位置：`openspec/changes/m1-vertical-slice/tasks.md:15`
- 严重级别：CRITICAL
- 现状描述：`create_elements` 入参规范要求所有元素项包含 `position` 与 `size`，但连线元素端点由几何算法实时计算，持久化结构中不应接收绝对坐标入参。
- 整改方案：在工具入参规范中区分连线与非连线字段要求，连线元素仅接收 `fromId`、`toId`、`fromAnchor`、`toAnchor` 与可选标签。

---

## 三、状态引擎与数据模型安全问题

### 3.1 reset 方法绕过不变量校验与事务机制
- 涉及位置：`src/canvas/store.ts:313-328`
- 严重级别：CRITICAL
- 现状描述：`reset` 方法直接替换内部文档对象，未执行 `checkStructureInvariants` 结构完整性校验，允许未经检查的文档数据绕过事务机制注入系统。
- 整改方案：在 `reset` 执行时调用 `checkStructureInvariants` 强制校验，校验失败直接拒绝。
- 整改状态：已整改（PR #19，df722e2）；恢复链路联动：结构非法数据在 `restoreCanvasFromStorage` 兜底空画布并返回 warning。

### 3.2 快照暴露对象未深层冻结
- 涉及位置：`src/canvas/store.ts:67-76`
- 严重级别：CRITICAL
- 现状描述：`getSnapshot` 与 `getDocument` 仅冻结了外层字典，内部具体元素对象未递归执行 `Object.freeze`，外部调用方仍可就地篡改元素属性。
- 整改方案：返回快照时对内部元素对象执行深层只读保护。
- 整改状态：已整改（PR #19，df722e2）：事务提交/构造/reset 产出文档统一经 `deepFreeze`，元素字典、元素及其嵌套 position/size/style 全部只读。

### 3.3 批量级联删除执行异常
- 涉及位置：`src/canvas/store.ts:230-251`
- 严重级别：CRITICAL
- 现状描述：在批量事务中，如果前置操作删除了节点，系统会自动级联清除连接该节点的连线；如果后续操作显式指定删除同一连线，系统因找不到该连线而抛出异常，导致整个合法事务被整体回滚。
- 整改方案：在 `applyOperation` 删除分支中增加判定，若目标元素已在本事务的前置级联操作中移除，转为幂等跳过，禁止抛出错误。
- 整改状态：已整改（PR #19，df722e2）：引入 `removedInTx` 集合记录本事务内已删元素，幂等跳过；删除从未存在元素仍拒绝。

### 3.4 连线不变量判定漏洞
- 涉及位置：`src/canvas/invariants.ts:33-61`
- 严重级别：CRITICAL
- 现状描述：结构不变量校验未限制连线两端引用的元素类型，允许连线端点连接至另一条连线，且允许 `fromId === toId` 的自身环路。
- 整改方案：增加校验规则，禁止连线两端指向 connector 元素，禁止自环连接。
- 整改状态：已整改（PR #19，df722e2）：不变量新增禁自环与禁连线连连线两条规则，事务与 reset 路径共用。

---

## 四、单元测试与验收环境缺陷

### 4.1 真实存储适配器与恢复提示测试盲区
- 涉及位置：`src/shared/__tests__/persistence.test.ts:10-52` 与 `openspec/changes/m1-vertical-slice/specs/canvas-store/spec.md:5-15`
- 严重级别：CRITICAL
- 现状描述：仅针对 `MemoryStorageAdapter` 编写了测试，真实环境使用的 `LocalStorageNamespaceAdapter` 测试覆盖为零；规格要求数据损坏时给出明确提示，但 store 层没有设计警告通知载体，导致恢复提示在自动化测试中不可验证。
- 整改方案：补充针对 `LocalStorageNamespaceAdapter` 的单元测试；在 store 中增加恢复警告状态读取或事件广播机制，并在单测中断言损坏数据下的警告文本。
- 整改状态：已整改（PR #19，df722e2）：适配器新增 5 例单测；warning 载体为 `RestoreResult.warning`，损坏与结构非法数据均有断言。测试过程中额外发现并修复降级分支接口误接（`MemoryStorageAdapter` 被强转为 `StorageLike`，参数错位致降级路径不可用，已改为形状匹配的 `InMemoryStorageLike`）。

### 4.2 DOM 测试环境配置缺失
- 涉及位置：`vitest.config.ts:8` 与 `openspec/changes/m1-vertical-slice/tasks.md:33, 46`
- 严重级别：CRITICAL
- 现状描述：当前测试环境配置为 `environment: 'node'`，项目中未安装 `jsdom` 与组件测试辅助工具，无法执行任务 4.4（面板组件测试）与任务 6.4（渲染冒烟测试）。
- 整改方案：安装测试环境依赖，或明确将 M1 冒烟测试划分为纯模型驱动测试。
- 整改状态：已整改（PR #19）：vitest 拆分 node/jsdom 双 project，引入 `jsdom` 与 `@testing-library/react`，渲染冒烟与交互测试均可在 CI 运行。

## 五、PR #18/#19 复审补充发现

### 5.1 CI 工作流不响应 PR 改基, 堆叠 PR 存在“未跑 CI 即合并”风险
- 涉及位置：`.github/workflows/ci.yml` 的 `on.pull_request`（默认 types 不含 edited, 且 branches 过滤目标分支）
- 严重级别：P0（流程风险, 非代码缺陷）
- 现状描述：PR #19 堆叠在 #18 分支上时因 base 分支过滤从未运行过 CI；#18 合并后 GitHub 也不会自动改基（仓库 delete_branch_on_merge=false, 仅 base 分支删除时才自动 retarget）与自动触发（无 edited 类型）。原群消息所述“合并后自动改基并触发 CI”与仓库实际行为不符。
- 整改方案：`pull_request` 增加 `types: [opened, synchronize, reopened, edited]`；合并 #18 后手动 `gh pr edit 19 --base main`，edited 事件即自动触发 CI；PR 分支上的 workflow 定义对自身事件生效，堆叠 PR 携带本修复后改基场景即被覆盖。
- 整改状态：已整改（PR #19）：ci.yml 已加 edited 类型；合并顺序操作改为“合并 #18 → 分支同步 main → push → 改基 #19 → CI 自动运行 → 绿后合并 #19”。

### 5.2 结构不变量缺少元素级字段校验, 字段损坏数据可致白屏
- 涉及位置：`src/canvas/invariants.ts` 的 `checkStructureInvariants`、`src/canvas/store.ts` create 路径
- 严重级别：P1
- 现状描述：反序列化仅校验文档顶层字段与 schemaVersion, 不变量仅查 id 一致性与连线引用；“合法 JSON + 正确版本 + 元素缺 position”可通过 reset 校验流入渲染层, `computeBoundingBox` 访问 undefined 属性 → TypeError → 白屏, 违背“损坏数据以空画布兜底、画布保持可用”的持久化承诺。
- 整改方案：`checkStructureInvariants` 新增元素级字段校验（position/size 为有限数值且 size 非负、text/shape 元素的 text 为字符串、shapeKind 与锚点枚举合法、connector 可选 text 若存在必须为字符串）；事务提交、reset、构造函数三条路径共用同一收口，恢复链路自动联动空画布兜底。
- 整改状态：已整改（PR #19）：新增上述全部校验与单测（缺 position/NaN/负 size/非字符串 text/非法 shapeKind/非法锚点/reset 拒绝），恢复链路新增“字段损坏→空画布兜底且可继续写入”测试。

### 5.3 boundingBoxesOverlap 文档注释与实现语义不一致
- 涉及位置：`src/shared/geometry.ts`
- 严重级别：P2（接口语义, B 线 NearbyElements 将复用）
- 现状描述：注释声称“间距 <= tolerance 即视为重叠”, 实现与既有测试断言均为严格小于（间距恰等于 tolerance 判不重叠, 容差 0 时边缘相接不重叠）。
- 整改方案：保留实现（行为已被测试锁定）, 修正注释为严格小于语义, 并补边界断言（间距恰等于容差 → false）。
- 整改状态：已整改（PR #18 补充提交）。

### 5.4 update 操作 patch 校验与 create 不对称
- 涉及位置：`src/canvas/store.ts` update 分支
- 严重级别：P2（M1 用户路径无影响）
- 现状描述：`patch: { text: 123 }` 或注入任意未知字段可通过 update；现依赖 5.2 的字段级不变量在提交层拦截字段值损坏，但未知字段注入仍会被浅合并进元素。
- 整改方案：C 线 update 工具接入前补 patch 白名单校验或合并后结果形状校验。
- 整改状态：记录待办（挂 M1 收尾/M2，随 C 线 update 工具一并处理）。

### 5.5 crypto.randomUUID 依赖 secure context
- 涉及位置：`src/canvas/interactions/userTransactions.ts`
- 严重级别：P2（部署形态相关）
- 现状描述：http + 非 localhost 环境打开时创建功能不可用。
- 整改方案：部署形态确认时补充降级路径或统一 https。
- 整改状态：记录待办（部署前处理）。

### 5.6 箭头 marker fill="context-stroke" 旧版 Safari 不支持
- 涉及位置：`src/canvas/renderer/CanvasView.tsx`
- 严重级别：P2（视觉降级, 不影响结构）
- 整改方案：M2 样式统一时改为显式 stroke 色或 CSS 变量方案。
- 整改状态：记录待办（M2）。

### 5.7 connector 端点每帧双算与 InlineTextEditor 卸载注释不准
- 涉及位置：`src/canvas/renderer/ElementView.tsx`（渲染与包围盒各算一次端点）、`src/canvas/components/InlineTextEditor.tsx:11`（注释称卸载会触发 blur, 实际 React 卸载不派发 blur 事件；守卫本身无害）
- 严重级别：P3（微性能/注释准确性）
- 整改方案：M2 收敛端点计算为单一来源；顺手修正注释。
- 整改状态：记录待办（M2）。
