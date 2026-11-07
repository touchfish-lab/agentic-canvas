# Design

## Context

命名空间存储服务(`src/shared/persistence.ts`)的读写入口是类型化的:`setItem<T>` 先 `JSON.stringify` 再写入,`getItem<T>` 读出后 `JSON.parse`。画布文档是有自身序列化格式与版本校验的数据,`saveDocumentToStorage` 直接把 `serializeCanvasDocument(doc)` 的文本当作一个值交给 `setItem`,于是文档在存储里被编码了两层。

读取方向的问题更严重:`getItem` 的 `catch` 把「解析失败」折叠成 `null`,与「键不存在」不可区分。`loadDocumentFromStorage` 因此把损坏内容判成「存储为空」,返回不带提示的空文档,`deserializeCanvasDocument` 里本就写好的损坏分支永远执行不到。

## Goals / Non-Goals

- Goals:让存储读取区分「不存在」与「无法解析」;画布文档以单层文本存储;损坏数据恢复时给出含可读原因的提示。
- Non-Goals:不改 `deserializeCanvasDocument` 的校验规则;不改渲染层的提示 UI;不迁移已写入的嵌套编码数据;不为执行记录命名空间设计损坏处理策略。

## Decisions

### D1:存储服务的原语是文本,类型化 JSON 是便捷层

底层 `localStorage` 与 `MemoryStorageAdapter` 的取值单位本来就是文本。新增 `getRawItem` / `setRawItem` 作为不解析内容的读写入口;`getItem` / `setItem` 保留为类型化便捷层,内部委托给原始入口,不另设第二套存储路径。B/C 线按 D12 自行持有记录结构,继续用类型化入口。

### D2:类型化读取入口解析失败时抛出,不返回 `null`

`getItem` 的 `catch` 是缺陷的根源:它让调用方无法区分「没有数据」与「数据坏了」。改为解析失败即抛出包含命名空间与键名的错误,让损坏在读取位置暴露。需要容忍损坏的调用方(画布文档恢复)走原始入口,自行把文本交给反序列化校验分支。

`getRawItem` 对底层存储访问异常(如隐私模式禁用 localStorage)仍返回 `null`:那是存储不可用,按既有降级策略处理,与「内容损坏」是两件事。

### D3:画布文档以单层文本存储

`saveDocumentToStorage` 改经 `setRawItem` 写入 `serializeCanvasDocument(doc)` 的结果,文档键里存的就是文档 JSON 本身。这样「直接在最终键写入合法文档 JSON」能正常恢复,「直接写入损坏文本」能进入反序列化的损坏分支,两条路径都由同一份文本判定,不会出现读一层、判另一层的情况。

`setItem` 对字符串值会再编码一层,用它存文档会让文档键的内容不是文档 JSON,验收标准里「同路径写入合法文档 JSON」无法成立。

### D4:恢复结果显式区分「未找到」

`loadDocumentFromStorage` 返回 `found` 标记,`restoreCanvasFromStorage` 据此判断是否恢复,不再为了探测存在性额外读一次存储。原实现先 `getItem` 判空、再完整加载,两次读取之间存储可能变化,且存在性判断依赖的正是被本次修复的错误语义。

### D5:不迁移嵌套编码的旧数据

旧的嵌套编码值读出来后解析结果是字符串而非对象,反序列化报「目标不是合法的 JSON 对象」,以空画布兜底并提示,用户不会在没有提示的情况下丢失内容。M1 仍处开发阶段,仓库没有真实用户数据;迁移逻辑会为一段临时格式留下长期维护负担,issue #22 也把版本迁移列为非目标。

## Risks / Trade-offs

| 风险 | 影响 | 缓解 |
| --- | --- | --- |
| 旧格式数据被判为损坏 | 开发者的本地画布被清空,但会显示提示 | 提示里写明原因;开发期数据可重建 |
| `getItem` 改为抛出 | B/C 线将来读取记录时必须自行决定损坏处理 | 接口注释写明两条入口的语义差别;损坏策略属于各线自己的记录格式 |
| `NamespaceStorageService` 增补方法 | 任何外部实现该接口的代码需补两个方法 | 接口仅在仓库内实现(两个适配器);变更随 shared 小 PR 请 B、C 确认 |