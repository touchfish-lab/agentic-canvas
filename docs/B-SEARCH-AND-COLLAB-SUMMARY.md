# B 线能力说明：可插拔语义检索与多人协同版本总结

> 对应课题：[PROJECT_BRIEF.md](./PROJECT_BRIEF.md) · 分工：[TEAM_PLAN.md](./TEAM_PLAN.md)（B5 / B2 / P1 组 2 与组 3）  
> 关联 Issue：#84 · OpenSpec Change：`b-semantic-search-and-collab-summary`

## 1. 可插拔元素检索（B5 / 组 2）

### 1.1 统一接口与模式

`src/agent/search/` 抽象出与具体供应商无关的 `CanvasElementSearcher` 接口，并由 `search_elements` 工具统一接入：

- `keyword`（默认）：本地精确多词 AND 匹配，覆盖 `text`、`shape`、`connector`、`image`（`alt` / `src`）与 `scene`（`title` / `spec`）全部元素类型，零网络开销；
- `semantic`：通过 `EmbeddingProvider` 调用服务端 `/api/embeddings` 代理获取文本向量，使用 `cosineSimilarity` 计算查询向量与画布元素向量相似度并按得分降序返回；
- `hybrid`：将向量余弦相似度（权重 `0.65`）与关键词归一化得分（权重 `0.35`）加权融合，兼顾精确词项与跨词面语义召回。

### 1.2 服务端代理、向量缓存与自动回退

- **服务端 `/api/embeddings`（`src/server/embeddings.ts`）**：校验 JSON 请求体与批量上限（单批最多 128 条、单条上限 4000 字符），使用服务端环境变量 `EMBEDDING_API_KEY`（缺省复用 `OPENAI_API_KEY`）、`EMBEDDING_BASE_URL`（缺省复用 `OPENAI_BASE_URL`）与 `EMBEDDING_MODEL`（默认 `text-embedding-3-small`）向上游转发，密钥永不暴露至浏览器。
- **内容指纹 LRU 缓存（`src/agent/search/semantic.ts`）**：以模型标识与文本哈希为键缓存最多 512 条向量，相同画布元素或重复查询直接命中本地缓存。
- **缺省密钥自动回退**：当未配置向量密钥（服务端返回 HTTP 503）或上游网络不可用时，`semantic` 与 `hybrid` 模式自动回退到本地分词与中文双字片段相关性检索，并在返回体中通过 `effectiveProvider: "keyword"` 与 `degradedReason` 如实说明实际执行路径。

### 1.3 环境变量配置参考

| 变量 | 说明 | 默认值 |
| --- | --- | --- |
| `VITE_AGENT_SEARCH_MODE` | 客户端默认检索模式（`keyword` / `semantic` / `hybrid`） | `keyword` |
| `EMBEDDING_API_KEY` | 服务端向量接口密钥（缺省回退 `OPENAI_API_KEY`） | 无 |
| `EMBEDDING_BASE_URL` | OpenAI-compatible 向量上游地址（缺省回退 `OPENAI_BASE_URL`） | `https://api.openai.com/v1` |
| `EMBEDDING_MODEL` | 向量模型名称 | `text-embedding-3-small` |

## 2. 多人协同归因上下文与版本总结汇报（B2 / 组 3）

### 2.1 「谁改了什么」常规上下文增强

`buildCanvasContext`（`src/agent/context/build.ts`）支持传入 `localActorIds` 与 `peerNames`：

- 通过 `classifyTransactionRole` 与 `resolveActorLabel` 将 `HistorySummary` 标注为 `local-user`（本地用户）或 `remote-user`（远程协作者），并附带可读参与方名称与简明操作摘要；
- 保持既有字符预算口径不变（`estimatedChars === renderCanvasContext(context).length`），已被撤销的事务与失效的中间状态不会进入模型上下文。

### 2.2 版本总结与汇报文案工具 `summarize_canvas_history`

`buildCanvasVersionSummary`（`src/agent/context/version-summary.ts`）基于 `resolveActiveTransactions` 过滤已撤销轮次后按时间正序重演有效事务流：

1. **三方贡献区分**：按 `episode` 汇总本地用户（`local-user`）、远程协作者（`remote-user`）与 `AI Agent`（`agent`）各自参与轮次及新建、修改、删除操作数量；
2. **已删除元素原名还原**：重演过程同步维护元素名称快照，即使用户或协作者后续删除了某节点，总结仍能准确说明删除前的元素名称；
3. **存活 ID 隔离**：`liveAffectedIds` 仅保留当前画布文档中仍然存在的元素 ID，防止模型拿已删元素 ID 发起后续修改；
4. **按场景聚焦输出**：工具支持 `focus` 参数（`all`、`who-changed-what`、`version-summary`、`report-copy`）与 `limitEpisodes`（1–50），以只读方式返回结构化数据与可直接使用的汇报文案草稿。
