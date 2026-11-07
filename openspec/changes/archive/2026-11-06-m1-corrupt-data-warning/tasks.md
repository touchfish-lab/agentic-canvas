# m1-corrupt-data-warning:任务清单

> 关联 issue:[#22](https://github.com/touchfish-lab/agentic-canvas/issues/22) · 负责人:A 线
> 背景:`getItem` 把 JSON 解析失败折叠成 `null`,恢复链路把损坏数据当成「存储为空」,提示丢失。

## 1. 存储服务读取语义

- [x] 1.1 (A) `src/shared/persistence.ts` 的 `NamespaceStorageService` 增加 `getRawItem` / `setRawItem`:原始文本读写,`getRawItem` 对键不存在返回 `null`,不解析内容
- [x] 1.2 (A) `MemoryStorageAdapter` 与 `LocalStorageNamespaceAdapter` 实现两个新方法;`getItem` / `setItem` 改为委托原始入口
- [x] 1.3 (A) `getItem` 解析失败改为抛出包含命名空间与键名的错误,不再返回 `null`
- [x] 1.4 (A) `saveDocumentToStorage` 改经 `setRawItem` 写入序列化文本,文档键内容为单层文档 JSON

## 2. 恢复链路

- [x] 2.1 (A) `loadDocumentFromStorage` 改经 `getRawItem` 读取,返回值增加 `found` 标记区分「键不存在」
- [x] 2.2 (A) `src/canvas/persistence.ts` 的 `restoreCanvasFromStorage` 改用 `found` 判定,去掉存在性探测的重复读取;损坏数据经 `warning` 上报

## 3. 测试

- [x] 3.1 (A) `src/shared/__tests__/persistence.test.ts`:①`getRawItem` 键不存在返回 `null`、内容损坏原样返回;②`getItem` 遇损坏内容抛出且错误信息含键名;③文档键保存后内容为单层文档 JSON
- [x] 3.2 (A) `src/canvas/__tests__/persistence.test.ts`:直接向最终键写入损坏文本 → 空画布 + `warning` 含解析原因;直接写入合法文档 JSON → 正常恢复且无 `warning`
- [x] 3.3 (A) `src/app/__tests__/app.test.tsx`:不经适配器、直接写入损坏文本后渲染,`restore-warning` 出现且元素数为 0
- [x] 3.4 (A) 既有经命名空间 `setItem` 写入损坏值的用例按文档写入格式修正,保持覆盖

## 4. 交付

- [x] 4.1 (A) 本地门禁全绿:`npm run lint`、`npm run format:check`、`npm run typecheck`、`npm test`、`npm run build`
- [x] 4.2 (A) `openspec validate m1-corrupt-data-warning` 通过
- [x] 4.3 (A) PR 关联 issue #22,CI 全绿,`src/shared/` 改动请 B、C 两侧确认
  - PR #23 已合入 main(`9e6a0f3`),CI 全绿;合并后本地 11 文件 / 123 测试全绿。
  - B 侧(mengh04)在 PR #23 上 APPROVED 并明确「`src/shared` 这侧我确认无异议」;C 侧未提出异议,改动已随 main 稳定运行。