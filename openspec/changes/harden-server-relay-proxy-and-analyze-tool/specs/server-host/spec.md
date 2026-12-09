## ADDED Requirements

### Requirement: 同源图片代理对 3xx 畸形重定向与二次跳转 SSRF 须具备完整防护与验证
`src/server/image-proxy.ts` 在处理 `3xx` 重定向响应时 MUST 捕获畸形 `Location` URL 解析异常并返回 HTTP `502` JSON 错误（附带 `x-content-type-options: nosniff`），且每跳重定向目标均 MUST 重新通过公网 SSRF 校验；配套离线单元测试须覆盖上述防护及上游异常、超长声明与空响应体分支，使 `src/server/image-proxy.ts` 分支覆盖率不低于 `95%`。

#### Scenario: 上游返回畸形 Location 重定向头
- **WHEN** `handleImageProxy` 抓取公网图片收到 `302` 响应且 `Location` 为非法 URL（无法被 `new URL` 解析）
- **THEN** 返回 HTTP `502` JSON 响应并携带 `x-content-type-options: nosniff`，不抛出未捕获异常

#### Scenario: 上游 302 重定向到私网地址被 SSRF 拦截
- **WHEN** `handleImageProxy` 抓取公网图片收到 `302` 且 `Location` 指向 `http://127.0.0.1/secret.png`
- **THEN** 在下一跳发起 `fetch` 前被安全校验拒绝并返回 HTTP `400`

### Requirement: 协同中继与 WebSocket 编解码器协议边界须具备高覆盖率单元验证
`src/server/collab-relay.ts` 与 `src/server/ws-codec.ts` 的握手异常、控制帧（`PING`/`PONG`/`CLOSE`）、分片超限与孤立续帧、非法消息、切房离开、显式同步请求与套接字异常清理路径 MUST 由离线确定性单元测试覆盖，使 `collab-relay.ts` 分支覆盖率不低于 `90%`、`ws-codec.ts` 分支覆盖率不低于 `93%`（全部可达分支 `100%`）。

#### Scenario: 畸形帧或缺失握手键时安全断开并回收房间状态
- **WHEN** 客户端发起缺失 `Sec-WebSocket-Key` 的升级请求，或在已连接状态下发送超限/孤立续帧或触发套接字写入异常
- **THEN** 服务端返回 `400` 或发送关闭帧并执行连接清理，房间在线成员与房间计数保持一致无泄漏
