# 设计说明: 规则引擎五类提示词对接与全图孤立节点修复

## 1. 提示词与五类规则精准映射

1. 结构体检入口通过 `RULE_ENGINE_SUGGESTION_RE`（`/(?:建议调用|请调用|请结合业务前后关系调用)\s*(?:arrange_elements|connect_elements|update_elements)/`）精准匹配 `rule-engine.ts` 五类 `finding.suggestion` 固定句式，并在自然语言异常词中仅加入明确问题措辞（`层级混乱|流向混乱|双向.*环路|重复节点`），不在外层体检入口放入裸工具名或泛词（`层级|流向|补充连线`），避免劫持用户带选区的显式连线或排布指令，同时确保工作台五类体检卡片发出的 `finding.suggestion` 均触发 `inspect_canvas` → 按报告原位修复 → 二次 `inspect_canvas` 复检链路。

## 2. 孤立节点全图联通（不受先前选区子集限制且不桥接既有集群）

`computeMissingConnections(snapshot, preferSelection = true)`：
- 当用户主动要求“连接选中节点”时保持 `preferSelection = true`，优先连接当前选区元素；
- 当进入体检自动修复 `findingKinds.has('isolated-node')` 分支时显式传入 `preferSelection = false`，跳过当前选区锁定子集，扫描画布全部顶层自由图形计算候选配对，并仅保留至少一端属于 `isolated-node` `finding.elementIds` 的配对生成 `connect_elements` 调用，防止桥接两个本来各自连通的集群。

## 3. 重复文案自动区分去重（防撞名顺延）

针对 `findingKinds.has('duplicate-content')`，按 `${element.type}:${element.text.trim()}` 分桶扫描顶层自由 `shape` / `text` 元素并记录同类型已占用文案集合；对节点数 `>= 2` 的分组保留第 1 个元素的原始文案，其余节点通过 `update_elements` 分配未被占用的 `${baseText}（分支 N）` 后缀自动区分名称。
