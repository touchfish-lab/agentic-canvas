# 提案：补强 provider-config 与 harness middleware 核心安全守卫分支覆盖率

## Why

`npm run test:gaps` 盲区扫描显示 `src/server/provider-config.ts`（63.5% 分支覆盖，202 未覆盖分支）与 `src/agent/harness/middleware.ts`（76.9% 分支覆盖，6 未覆盖分支）存在较多安全守卫与异常处理分支尚未被单元测试覆盖。

## What Changes

- 扩展 `src/server/__tests__/provider-config.test.ts`，系统覆盖 SSRF（IPv4/IPv6/元数据主机）、损坏配置文件恢复、env 预设推断、`update`/`testConnection` 全诊断与超时/截断分支、子服务密钥隔离以及 CSRF/Host/Origin/HTTP 状态码守卫；
- 扩展 `src/agent/harness/__tests__/middleware-steering-guards.test.ts`，将 `middleware.ts` 的插件透传/容错与删除目标过滤分支覆盖率提升至 100%；
- 明确不做：不修改生产源码与 `src/shared/`。
