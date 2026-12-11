# 任务清单

## 1. 源码安全与校验一致性修复

- [x] 1.1 在 `src/server/image-proxy.ts` 捕获 `3xx` 重定向 `new URL(location, current)` 异常并返回 HTTP `502` JSON 响应（带 `nosniff`）
- [x] 1.2 在 `src/tools/builtin/analyze-reference.ts` 抽取共享 `validateImageUrl` 校验，使 `dryRun` 与 `execute` 一致校验非空与 `http(s)` 协议

## 2. 高覆盖率离线单元测试补齐

- [x] 2.1 扩充 `src/server/__tests__/image-proxy.test.ts`，覆盖畸形 `Location`、重定向 SSRF 拦截、多跳成功/超限、缺 `Location`、上游非 2xx、`fetch` 异常、超长 `content-length` 与空响应体（`image-proxy.ts` 分支覆盖率 `>= 95%`）
- [x] 2.2 新增 `src/tools/__tests__/analyze-reference.test.ts`，覆盖 `execute` 与 `dryRun` 全部成功/降级/异常/校验分支（`analyze-reference.ts` 分支覆盖率 `100%`）
- [x] 2.3 扩充 `src/server/__tests__/collab-relay.test.ts`，覆盖 `ws-codec` 与 `collab-relay` 握手异常、控制帧、畸形帧断开、非法 JSON/join、切房、显式 `sync-request`、`tx`/`sync-snapshot` 边界、`getRoomPeers` 去重与套接字清理（`collab-relay.ts` `>= 90%`、`ws-codec.ts` `>= 93%` 且全部可达分支 `100%`）

## 3. 验收与全量门禁

- [x] 3.1 验证覆盖率指标达标且 `npm run test:gaps` 8/8 变异探针全部击杀
- [x] 3.2 全量本地门禁通过：`openspec validate --all --strict`、`lint`、`format:check`、`typecheck`、`npm test`、`build`、`build:server`、`eval:mock`、`test:matrix`
