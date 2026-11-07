# M0 收敛会材料(任务 6.1 准备)

> 起草:成员 C(技术负责人) · 按 TEAM_PLAN M0 流程「C 出草案 → 三人异步评论 → 2 小时收敛会定稿」
> 用法:会前各成员对第一部分每项决策标注 👍(同意)或写评论;会上只讨论有异议的项与第二部分待定案项。

---

## 第一部分 · 11 项接口决策确认(D8~D18,已写入 design.md)

已随 PR #2 落形为代码的决策标注如下,评审时重点看代码形状是否与决策一致。

| # | 决策 | 一句话内容 | 相关线 | 落形位置 | A | B | C |
|---|------|-----------|--------|----------|---|---|---|
| D8 | 数据模型与连线 | 三类元素;connector 以元素 ID 引用,端点随移动重算 | A,C,B | `src/shared/element.ts`(PR #4) | 👍 | | 👍 |
| D9 | store 事务写入 | 只有 batch/事务形态;整体成败;origin/actorId/episode 必填 | A,B,C | `src/shared/transaction.ts` 校验 + `src/canvas/store.ts`(PR #4);端口见 `src/shared/tool-protocol.ts` | 👍 | | 👍 |
| D10 | ID 生成与引用 | 真实 ID 执行层分配;模型用 tempId 引用 | C,B | `src/tools/temp-id.ts`(PR #2) | 👍 | | 👍 |
| D11 | 工具协议 provider 无关 | 中立 schema;翻译归 Runtime | C,B | `src/shared/tool-protocol.ts`(PR #10 上移) | 👍 | | 👍 |
| D12 | 执行记录持久化 | A 提供分命名空间存储;B/C 持有各自记录结构 | A,B,C | `src/shared/persistence.ts`(PR #4) | 👍 | | 👍 |
| D13 | affectedIds 反查 | 执行结果携带 affectedIds;store 提供 highlight/focus | C,A,B | `src/shared/tool-protocol.ts` + `src/canvas/store.ts`(PR #4/#10/#12) | 👍 | | 👍 |
| D14 | 事务流格式 | 操作数组 + origin + actorId + episode + HLC;排序按 (HLC, actorId) | 全员 | `src/shared/transaction.ts`(PR #4,含标准 Kulkarni HLC) | 👍 | | 👍 |
| D15 | 冲突策略 | 元素级 LWW + 事务原子应用;不用 CRDT | A,C | `src/shared/transaction.ts` `compareTransactionOrder` | 👍 | | 👍 |
| D16 | 撤销语义 | 逆向 patch;粒度 episode;撤销即广播事务 | C,A,B | `src/shared/transaction.ts` `reverts?` + `src/app/useCanvasUndo.ts`(M2 已实现) | 👍 | | 👍 |
| D17 | 服务器职责 | 纯中继 + 房间 + 在线列表;校验只在发起端 | A,C | — (接口冻结,实现排 M3) | 👍 接口 | | 👍 |
| D18 | 降级开关 | 协同故障切单机;P0 独立于协同组件 | A,B | — (接口冻结,实现排 M3) | 👍 接口 | | 👍 |

另需会上正式确认(已在 proposal.md 定案、走个流程):**D5 仓库单包形态**(前后端共用 package.json + `tsconfig.server.json`,已落地)、**D7 模型调用经 server 中转**(key 只在 server 端环境变量)。

### A 列确认记录(2026-11-06 补签)

A 列此前为空。成员 A 按「逐项核对代码形状是否与决策一致」补签,核对方式如下:

| 决策 | A 侧核对依据 |
|---|---|
| D8 | `src/shared/element.ts:78` 的 `type: 'text' \| 'shape' \| 'connector'`;`:111` 明确 connector 通过 `fromId`/`toId` 引用,**禁止持久化绝对坐标端点** |
| D9 | `src/shared/transaction.ts` 的 `validateTransactionAttribution` 强制 `origin`/`actorId`/`episode`;`src/canvas/store.ts:124` 的 `applyTransaction` 为唯一写入路径 |
| D10 | `src/tools/temp-id.ts` 的 `TempIdMapper`:`allocateRealId` 由执行层分配,`bind`/`resolve` 支撑模型侧 `tmp-` 引用 |
| D11 | `src/shared/tool-protocol.ts` 为 provider 无关的中立 schema,`ToolDefinition.inputSchema` 不含任何供应商字段 |
| D12 | `src/shared/persistence.ts:40` 的 `NamespaceStorageService` 按命名空间读写,不依赖 B/C 记录结构 |
| D13 | `src/shared/tool-protocol.ts:114` 的 `affectedIds`;`src/shared/store.ts:97/102` 的 `setHighlight`/`setFocus` |
| D14 | `src/shared/transaction.ts` 的 `createHlc` 与 `compareTransactionOrder`,按 `(HLC, actorId)` 全序比较 |
| D15 | `compareTransactionOrder` + `store.applyTransaction` 的原子提交;仓库内无 CRDT 依赖 |
| D16 | `src/shared/transaction.ts:59` 的 `reverts?` + `src/app/useCanvasUndo.ts` 的事务级撤销(M2 `1a44e59` 实现) |
| D17/D18 | 接口形态冻结于 shared,协同通道实现排 M3;A 线确认**接口口径**无异议,实现待建 |

D17/D18 标注为「👍 接口」而非「👍」:这两项是协同范围的**接口决策**,实现尚未开始(A 线 M3 范围)。A 线确认的是接口方向,不代签实现完成。

---

## 第二部分 · 待定案项(C 草案,会上定稿)

### 议题 1 · 模型供应商与调试/演示两档模型

**决策格式**(会上填空):

- 调试档:________(供应商 / 模型名)
- 演示档:________(供应商 / 模型名)
- key 管理人:成员 B(确认)
- 环境变量约定(建议,server 端):`MODEL_BASE_URL` / `MODEL_API_KEY` / `MODEL_NAME`,两档用前缀区分(如 `MODEL_DEBUG_*` / `MODEL_DEMO_*`)

**C 草案建议**:

- 两档都走 **OpenAI 兼容端点**(D4 允许 OpenAI 兼容 + Anthropic SDK 双实现;调试档若选国内可达的兼容服务,网络与费用都稳,演示前再用演示档跑通)
- 调试档标准:便宜、快、function calling 稳定(国内兼容端点的 flash/turbo 级)
- 演示档标准:指令跟随与多步工具编排强(旗舰级),演示视频用它
- B 会上报告手头可用的 key 与额度,据实填空;Anthropic 直连如不可达,演示档在国内兼容端点的旗舰模型里选

### 议题 2 · localStorage vs IndexedDB(D6 待确认)

**C 草案建议:localStorage**。理由:

- 负载估算:课题规模百级元素,JSON 序列化 < 100KB,localStorage 5MB 上限余量充足;执行记录 TEAM_PLAN A5 已要求设条数上限
- 同步 API:store 集成零时序问题;IndexedDB 异步加载会牵连 store 初始化与「刷新后恢复」链路
- D6 已定义两者接口等价,后续真要切不影响其他线
- 反对条件:若 A 在实现中发现单键超限或性能问题,再评估 IndexedDB(会上给 A 一票否决权)

### 议题 3 · connector 端点重算的锚点模式(design Open Questions)

**状态更新(2026-10-06)**:PR #4 已落地平铺表示并带实现与测试,C 方评审后撤回原嵌套式草案,采纳 A 版:

```ts
// PR #4 已合入形状(src/shared/element.ts)
type AnchorPosition = 'top' | 'right' | 'bottom' | 'left' | 'center' | 'auto'

interface ConnectorElement extends BaseElement {
  fromId: string
  toId: string
  fromAnchor?: AnchorPosition   // 默认按 'auto' 处理
  toAnchor?: AnchorPosition
  text?: string                 // 连线标签,可选
}
```

收敛会只剩两个确认点:

1. **`'auto'` 的几何算法**:建议「中心连线 + 包围盒求交」(方案 b,见下表),bbox/求交函数放 shared geometry(A7 主笔,B 的 NearbyElements 与 C 的 arrange_elements 共用)
2. **`'center'` 锚点语义**:与 `'auto'` 的区别是什么(center 是否=连线画到元素中心、穿过元素体?)——需 A 给出定义并写进渲染注释

| 方案 | 内容 | 优 | 劣 |
|------|------|----|----|
| a 中心连线 | 端点=两元素中心 | 零几何代码 | 线穿过元素,观感差 |
| b 边界交点(建议) | 中心连线与包围盒求交,交点为端点 | 观感正确;纯几何无新字段 | 需 bbox 求交(几十行) |

### 议题 4 · 流程杂项

1. **分支保护(任务 1.5)**:已定案,不配置。核实结论:组织 `touchfish-lab` 为 GitHub Free 计划,该计划对私有仓库不提供分支保护功能,条目从 `m0-foundation` 任务清单移除;所有者决定组织套餐、仓库可见性与仓库归属均维持现状。决策记录与后续触发条件见 [issue #15](https://github.com/touchfish-lab/agentic-canvas/issues/15)。由此合并门禁中的「至少一人 approve」由评审纪律与 PR 记录承载,CI 状态检查也不阻断合并,合并前需人工确认。
2. **看板建档**:GitHub Projects 建 M0 看板,11 项决策与议题各建 issue,谁领谁关
3. **M1 变更范围**(任务 6.3):确认后由任一成员发起 `/opsx:propose`(M1 最小垂直切片:Mock Agent + 首工具端到端)

---

## 第三部分 · 收敛会议程(2 小时)

| 时长 | 议题 |
|------|------|
| 15min | PR #2 评审收口:工具协议接口形状,重点 `transaction.ts`(D14)与任务 2.2 的对齐方式 |
| 40min | 逐项过 D8~D18(只讨论有异议项;无异议项静默通过) |
| 25min | 议题 1~3 定稿(供应商 / 存储 / 锚点) |
| 20min | A/B 接口草案评审(见 [M0-INTERFACE-DRAFTS.md](./M0-INTERFACE-DRAFTS.md)),A/B 认领改写 |
| 10min | 议题 4 流程杂项 |
| 10min | 缓冲与会后动作分派 |

## 会后动作清单

- [ ] A:任务 2.1~2.4 接口文件 PR(参照草案改写,合入 main 即接口冻结)
- [ ] B:任务 4.1~4.3 接口文件 PR(同上)
- [ ] A:任务 5.x headless store 骨架 PR
- [ ] 三人:M1 change proposal(6.3)
- [x] owner:分支保护(1.5)——决定不配置,组织套餐、仓库可见性与归属维持现状,记录见 [issue #15](https://github.com/touchfish-lab/agentic-canvas/issues/15)
- [ ] 议题 1~3 定案回写 design.md 与 TEAM_PLAN
