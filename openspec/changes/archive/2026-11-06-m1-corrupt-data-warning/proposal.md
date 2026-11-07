# Proposal

## Why

`NamespaceStorageService.getItem` 把「键不存在」与「内容无法解析」都折叠成 `null`(`src/shared/persistence.ts:146-154` 的 `LocalStorageNamespaceAdapter`,`:55-63` 的 `MemoryStorageAdapter`)。`loadDocumentFromStorage` 据此判断 `!raw` 即视为存储为空,返回空文档且不带 `warning`;`deserializeCanvasDocument` 的损坏分支根本拿不到输入。

后果是恢复链路的行为与 M1 规格「损坏或版本无法识别的数据必须(MUST)以空画布兜底并给出提示,不得静默丢弃用户数据而无提示」相反:浏览器里直接写入损坏 JSON 后刷新,画布正确兜底为空,但 header 无任何提示,用户无法区分「画布本来就空」与「数据坏了被丢弃」。

现有测试没能发现该缺陷,是因为它经 `adapter.setItem` 写入:该入口先 `JSON.stringify` 一层,`getItem` 解析时恰好还原出损坏字符串,再由 `deserializeCanvasDocument` 报错。真实世界的损坏数据(在最终键上直接写坏)走的是另一条路径。

## What Changes

- `src/shared/persistence.ts`:
  - `NamespaceStorageService` 增加无损读取入口 `getRawItem(namespace, key)`:键不存在返回 `null`,存在则返回原始文本,解析失败不再折叠为 `null`;配套 `setRawItem(namespace, key, raw)` 以原始文本写入。
  - `saveDocumentToStorage` 改经 `setRawItem` 写入 `serializeCanvasDocument` 的结果,文档键内保存的就是数据模型的序列化格式本身(单层编码)。
  - `loadDocumentFromStorage` 改经 `getRawItem` 读取,返回值显式区分「不存在」与「存在但损坏」,损坏时返回含可读原因的 `warning`。
- `src/canvas/persistence.ts`:`restoreCanvasFromStorage` 复用 `loadDocumentFromStorage` 返回的存在性标记,去掉重复读取;损坏数据触发 `warning` 上报。
- 测试:`src/shared/__tests__/persistence.test.ts`、`src/canvas/__tests__/persistence.test.ts`、`src/app/__tests__/app.test.tsx` 补「直接向最终键写入」的用例,锁定真实损坏路径的提示行为;既有经命名空间 `setItem` 的用例改为按文档的写入格式写入。

不涉及渲染层提示 UI、反序列化校验逻辑与数据模型类型。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `canvas-store`:新增(ADDED)requirement「无损读取与损坏数据显式报告」——存储服务的读取入口必须区分不存在与无法解析;画布文档恢复必须经无损读取入口取得原始文本,损坏或版本不可识别时以空画布兜底并给出含可读原因的提示。

## Impact

- 代码:`src/shared/persistence.ts`(接口加两个方法、两个适配器各实现、读写函数改走无损入口)、`src/canvas/persistence.ts`(恢复函数简化),净增约 40 行;测试 +4 到 +5 个用例。
- 存储格式:文档键的内容由「JSON 字符串再序列化一层」变为「文档 JSON 本身」。仓库尚无真实用户数据,旧的嵌套编码值恢复时按损坏处理并给出提示,不会静默丢弃。
- 接口:新增方法为增量,既有 `getItem` / `setItem` 语义不变,B/C 线的记录读写不受影响。
- 风险:低。改动集中在 A 线的持久化层;`src/shared/` 的改动按 AGENTS.md 单独走小 PR 并请 B、C 两侧确认。