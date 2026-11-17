# B 线可插拔语义检索与多人协同归因总结任务清单

## 1. OpenSpec 与协作基线

- [x] 1.1 创建跟踪 Issue #84 与 `feat/b-semantic-search-and-collab-summary` 特性分支
- [x] 1.2 完成 `b-semantic-search-and-collab-summary` 工件并通过 `openspec validate`

## 2. 服务端向量代理（B5）

- [x] 2.1 新增 `src/server/embeddings.ts`，实现 `/api/embeddings` 参数校验、503 无密钥提示与上游向量归一化转发
- [x] 2.2 在 `vite.config.ts` 挂载 `/api/embeddings` 开发/预览代理路由（与 Issue #85 解耦，避免冲突）

## 3. 可插拔元素检索子系统（B5 / 组 2）

- [x] 3.1 新建 `src/agent/search/`（`types.ts`、`keyword.ts`、`semantic.ts`、`hybrid.ts`、`index.ts`）并在 `src/agent/index.ts` 导出
- [x] 3.2 升级 `src/tools/builtin/search-elements.ts` 与 `src/tools/builtin/index.ts`，支持 `mode` 参数与可插拔检索器注入

## 4. 多人协同归因解释与版本总结汇报（B2 / 组 3）

- [x] 4.1 新建 `src/agent/context/version-summary.ts`，实现有效事务流重演、已删除元素名称还原、三方贡献汇总与汇报文案生成
- [x] 4.2 扩展 `src/agent/context/types.ts`、`build.ts`、`render.ts` 与 `index.ts`，在 `HistorySummary` 注入本地用户/远程协作者角色并补充提示词指引
- [x] 4.3 新增只读工具 `src/tools/builtin/summarize-history.ts`，接入 `src/tools/builtin/index.ts` 与 `src/app/assembly.ts`

## 5. 测试验证与交付文档收尾（M4）

- [x] 5.1 编写 `search.test.ts`、`embeddings.test.ts` 与 `version-summary.test.ts` 自动化测试
- [x] 5.2 新增 `docs/B-SEARCH-AND-COLLAB-SUMMARY.md` 并更新 `docs/M1-ACCEPTANCE.md` 的 B 线验收记录
- [x] 5.3 通过 `openspec validate --all`、`lint`、`format:check`、`typecheck`、`test` 与 `build` 全部门禁并提交 PR
