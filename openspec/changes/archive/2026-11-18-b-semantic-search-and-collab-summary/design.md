# Design: B 线可插拔语义检索与多人协同归因版本总结

## 1. 可插拔检索架构（`src/agent/search/`）

### 1.1 统一检索接口

- 定义 `CanvasElementSearcher` 接口：
  - `mode: SearchMode`（`'keyword' | 'semantic' | 'hybrid'`）
  - `search(elements, request, signal?) => Promise<ElementSearchResponse>`
- 返回体 `ElementSearchResponse` 明确携带：
  - `mode`：本次请求的检索模式；
  - `effectiveProvider`：实际生效的执行器（`'keyword' | 'embedding' | 'hybrid'`）；
  - `degradedReason?`：当请求 `semantic` 或 `hybrid` 但远端向量接口不可用（例如 HTTP 503 未配置密钥或网络异常）时，记录降级原因并回退至本地相关性检索；
  - `total` 与 `matches`（`ElementSearchMatch[]`）。

### 1.2 向量代理与余弦相似度计算

- **服务端 `/api/embeddings`（`src/server/embeddings.ts`）**：
  - 仅接受 `POST` 请求，校验 JSON 请求体 `{ input: string | string[], model?: string }`（单批上限 128 条、单条上限 4000 字符）；
  - 读取服务端环境变量 `EMBEDDING_API_KEY`（缺省回退 `OPENAI_API_KEY`）、`EMBEDDING_BASE_URL`（缺省回退 `OPENAI_BASE_URL` 或 `https://api.openai.com/v1`）、`EMBEDDING_MODEL`（默认 `text-embedding-3-small`）；
  - 未配置密钥时返回 HTTP 503；配置后向 `${baseURL}/embeddings` 发起请求并按 `index` 排序返回 `{ model, embeddings: number[][] }`。
- **前端向量计算与缓存（`src/agent/search/semantic.ts`）**：
  - 实现 `cosineSimilarity(left, right)`；
  - 按「provider 模型标识 + 查询/元素可检索文本哈希」维护容量上限为 512 条的 LRU 缓存，同一内容多次查询免重复请求；
  - `hybrid` 模式将向量余弦分数归一化后按 `0.65` 权重与关键词归一化得分 `0.35` 权重相加，保证精确词项命中与近义概念召回同时兼顾。

### 1.3 工具接入策略

- `search_elements` 工具入参新增可选 `mode: 'keyword' | 'semantic' | 'hybrid'`；
- 未指定 `mode` 时采用装配层配置的默认模式（未设置 `VITE_AGENT_SEARCH_MODE` 时默认 `'keyword'`），保证既有离线单测与默认零密钥调用不产生额外网络往返。

## 2. 多人协同归因解释与版本总结引擎（`src/agent/context/version-summary.ts`）

### 2.1 有效事务重演与已删除元素原名还原

- 调用 `resolveActiveTransactions(snapshot.transactions)` 过滤已被撤销事务及撤销回退事务自身，得到按时间正序排列的有效事务流，并记录被撤销事务数量（`revertedEpisodeCount`）。
- 维护重演过程中的元素状态字典：
  - `create`：记入重演表并提取类型与可读标题；
  - `update`：对比重演前状态与更新后字段，生成可读变更描述（文本前后变化、位移、缩放、样式或场景更新）；
  - `delete`：从重演表中读取删除前的元素标题后再移除，确保「谁删除了什么」无需依赖当前存活文档即可准确说明。

### 2.2 角色区分与防幻觉 ID 隔离

- 依据 `origin` 与 `localActorIds`（默认包含 `LOCAL_USER_ACTOR_ID`）划分三类参与角色：
  - `local-user`（本地用户）
  - `remote-user`（远程协作者，可结合 `peerNames` 显示名称）
  - `agent`（AI Agent）
- 汇总输出的 `liveAffectedIds` 仅保留当前仍存在于 `snapshot.document.elements` 的元素 ID，防止模型后续拿着已删除元素 ID 发起无效工具调用。
- 面向用户的只读工具 `summarize_canvas_history` 仅读取 `CanvasStoreSnapshot` 生成结构化输出与四类聚焦汇报文案（`'all' | 'who-changed-what' | 'version-summary' | 'report-copy'`），不写入任何画布事务。
