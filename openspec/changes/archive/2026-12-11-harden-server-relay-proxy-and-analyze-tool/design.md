# 设计说明

## 1. 图片代理 `3xx` 畸形 `Location` 防护

在 `src/server/image-proxy.ts` 的 `3xx` 分支中：
- 若 `location === null`，沿用既有 `break`（最终返回 `502`）；
- 调用 `new URL(location, current)` 时包裹 `try / catch`，解析抛出时直接返回 `502` JSON 响应（`{ error: '图片重定向地址无效' }`）并附带 `x-content-type-options: nosniff`，避免未捕获 `TypeError` 冒泡到外层请求处理循环。
- 解析成功后在下一轮 `for` 循环开头立即重新执行 `isSafeHttpUrl` + `assertSafeRemoteUrl`，持续保证多跳重定向无法绕过 SSRF 检查。

## 2. `analyze_reference` 共享参数校验

在 `src/tools/builtin/analyze-reference.ts` 抽取纯函数 `validateImageUrl(call)`：
- 同时被 `execute` 与 `dryRun` 调用；
- 校验 `imageUrl` 为非空字符串且匹配 `/^https?:\/\//i`；
- 不通过时统一返回 `code: 'invalid_params'`、`path: '/imageUrl'` 的结构化失败结果，保证预览与执行阶段校验口径完全一致。

## 3. 离线确定性单元测试策略

- `image-proxy.test.ts`：使用 `vi.stubGlobal('fetch', ...)` 构造全部 HTTP 响应与错误路径，不依赖外网，全路径毫秒级执行。
- `analyze-reference.test.ts`：通过 `vi.mock('../../canvas/visual/providers', ...)` 隔离 `createVisionProviders` / `runVisionChain`，精准覆盖主路径（无降级、有降级、带/不带 `caption` 与 `analysis`）、`Error` 与非 `Error` 抛出及 `dryRun` 校验分支。
- `collab-relay.test.ts`：保留原有真实 loopback HTTP Upgrade 集成用例，并补充基于内存假 `Duplex` 套接字与 `WsFrameDecoder` 的快速单元测试，确定性触发异常路径（缺 `sec-websocket-key`、畸形 URL、`PING`/`PONG`、`CLOSE`、解码器抛错、套接字 `write` 抛错、`end`/`error` 事件、非法 JSON、缺 `type`、非法 `join`、切房、显式 `sync-request`、`tx`/`sync-snapshot` 边界与 `getRoomPeers` 去重）。
