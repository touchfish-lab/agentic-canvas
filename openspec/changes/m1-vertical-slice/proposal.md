# Proposal

## Why

M0 的接口契约(工具协议、数据模型、事务流、store 骨架)已基本合入 main,但系统尚无任何可运行的用户可见行为。按 TEAM_PLAN 第七节,M1 是最小垂直切片:三线并行把「Mock 对话 → 工具执行 → store 写入 → 元素出现在画布」这条链路打穿,让接口冻结的成果第一次接受端到端验证,并把集成风险从 M2 提前暴露。

## What Changes

- **C 线**:Tool Registry 落地为可运行实现(`createToolRegistry`:注册、`execute` 内置校验、dry-run);实现首个内置工具 `create_elements`(tempId 分配、归因事务产出、affectedIds 返回);入参校验器(schema 结构校验 + 语义校验)。
- **A 线**:headless store 补完至 M1 完成态(M0 骨架已在 PR #4);画布持久化基础(分键 localStorage 读写、刷新恢复、损坏数据兜底);最小 SVG 渲染(三类元素、store 订阅驱动)与用户创建交互。
- **B 线**:Agent Runtime 接口定义落 `src/shared/`(吸收 M0 未完成的任务 4.1~4.3,按 m0-foundation 的 agent-runtime 规格);Mock Agent 脚本化实现(离线可用);对话面板骨架(消息流、执行记录、Mock 模式装配)。
- **联调验收**:vitest 集成测试打穿首工具端到端用例:Mock 脚本触发 `create_elements` → registry 校验执行 → store 事务写入 → 订阅者收到事件 → 渲染层元素出现 → 面板显示执行记录。注册表单测无法替代这条用例(TEAM_PLAN M1 明确要求)。
- 不接真实模型 API(属于 M2);不做完整交互(框选、拖拽、编辑,属于 M2);不做撤销/diff/日志(属于 M2/M3)。

## Capabilities

### New Capabilities

- `canvas-rendering`:最小画布渲染与创建交互。覆盖三类元素的 SVG 绘制、store 订阅驱动的重渲染、用户创建元素入口(工具栏/双击)、connector 端点随元素位置的自动计算(锚点 `auto`)。
- `agent-panel`:对话面板骨架。覆盖用户发起指令(Mock 模式)、消息流展示、执行记录(指令 → 工具调用 → 结果)展示、回复引用元素的 affectedIds 定位联动(依赖 store highlight 瞬态)。

### Modified Capabilities

- `tool-calling-protocol`:新增(ADDED)requirements——内置工具 `create_elements` 的行为契约(tempId 映射、批量创建、校验拒绝规则)与首工具端到端链路要求。
- `canvas-store`:新增(ADDED)requirement——画布刷新恢复(保存、刷新后恢复、损坏数据以空画布兜底并提示),M1 范围为画布文档单键,执行记录键仅预留命名空间。
  - 归档说明:该 requirement 正文已随 PR #32(`a8a3f1a`)并入 `openspec/specs/canvas-store/spec.md`(去掉了「选型以收敛会议题 2 定案为准」这类临时括号,内容等价)。因此本 change 不保留 `specs/canvas-store/spec.md` 增量,否则归档时 ADDED 会撞同名 requirement 而被拒绝。见 issue #65。

## Impact

- 代码:`src/tools/`(registry 实现、builtin/、validate.ts)、`src/canvas/`(store 补完、persistence、renderer/)、`src/shared/`(Runtime 接口类型,B 主笔,三人评审)、`src/agent/`(mock 实现、panel/)、`src/app/`(Mock 模式装配)。
- 前置依赖:m0-foundation 全部任务合入 main(PR #4 修复 HLC 缺陷后合并,6.2 达成);收敛会三议题中「存储选型(议题 2)」与「锚点 auto 算法(议题 3)」的定案是 A 线持久化与渲染实现的直接输入。
- 无破坏性变更:全部为新增实现,M0 冻结的接口形状不变;若实施中发现接口需修订,按协作规则回 m0 工件或另提 change。
- 测试:PR 必带测试(AGENTS.md);端到端用例进 CI。
