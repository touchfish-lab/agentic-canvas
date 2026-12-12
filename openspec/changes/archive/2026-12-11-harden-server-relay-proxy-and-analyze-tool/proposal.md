# 加固图片代理畸形重定向防护、analyze_reference dryRun 校验一致性与协同中继边界覆盖

## 背景与问题

对最新 `main` 基线的覆盖率扫描与源码走查暴露出两处真实边界缺陷及三个关键低覆盖模块：

1. `src/server/image-proxy.ts`（分支覆盖率 `71.87%`）在 `3xx` 重定向分支直接执行 `new URL(location, current)` 而未捕获异常，上游返回畸形 `Location` 响应头时会抛出未捕获 `TypeError`；同时缺少重定向跳转私网 SSRF 拦截、多跳超限、上游异常与声明超长响应等安全边界用例。
2. `src/tools/builtin/analyze-reference.ts`（分支覆盖率 `0%`）尚无任何单元测试；且 `dryRun` 漏掉了 `execute` 已有的 `http(s)` 协议白名单校验，预览阶段会误放行 `javascript:` / `file:` 等非 `http(s)` URL。
3. `src/server/collab-relay.ts`（分支覆盖率 `61.9%`）与 `src/server/ws-codec.ts`（分支覆盖率 `82.25%`）承载自研 RFC 6455 WebSocket 编解码与协同房间中继，缺少协议控制帧、畸形帧断开、非法握手、非法/未知消息、切房清理与重复 `actorId` 去重等关键路径的回归单测。

## 目标与变更内容

- **图片代理畸形重定向防护**：在 `src/server/image-proxy.ts` 捕获 `new URL(location, current)` 解析失败并返回 HTTP `502` JSON 错误（带 `x-content-type-options: nosniff`），不产生未捕获异常。
- **`analyze_reference` 预览校验对齐**：抽取共享 URL 校验逻辑，使 `dryRun` 与 `execute` 一致拒绝空串与非 `http(s)` 协议 URL。
- **高覆盖率边界测试补齐**：
  - `src/server/__tests__/image-proxy.test.ts`：覆盖多跳重定向、重定向至私网 SSRF 拦截、畸形 `Location`、缺失 `Location`、超限跳转、上游非 2xx、`fetch` 异常、超长 `content-length` 与空响应体，分支覆盖率 `>= 95%`。
  - `src/tools/__tests__/analyze-reference.test.ts`：新增完整单元测试，覆盖 `execute` 与 `dryRun` 全分支，分支覆盖率 `100%`。
  - `src/server/__tests__/collab-relay.test.ts`：补齐 `ws-codec` 与 `collab-relay` 协议边界、异常处理与房间生命周期单测，使 `collab-relay.ts` 分支覆盖率 `>= 90%`、`ws-codec.ts` 分支覆盖率 `>= 93%`（全部可达分支 `100%`）。

## 非目标（Non-goals）

- 不修改 `src/shared/` 公共类型；
- 不改变 WebSocket 线协议格式或前端 UI 交互。
