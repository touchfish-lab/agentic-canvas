## ADDED Requirements

### Requirement: analyze_reference 工具在 dryRun 与 execute 阶段须保持一致的 URL 协议校验
`src/tools/builtin/analyze-reference.ts` 的 `dryRun` 与 `execute` MUST 使用相同的 `http(s)` URL 校验规则，对空字符串或非 `http(s)` 协议（如 `javascript:`、`file:`）统一返回 `code: 'invalid_params'`、`path: '/imageUrl'`；其离线单元测试须覆盖全部执行、降级、错误与预览分支（分支覆盖率 `100%`）。

#### Scenario: dryRun 阶段传入非 http(s) URL
- **WHEN** 调用 `analyzeReferenceHandler.dryRun` 且 `imageUrl` 为 `file:///etc/passwd` 或 `javascript:alert(1)`
- **THEN** 返回 `{ kind: 'error', error: { ok: false, code: 'invalid_params', path: '/imageUrl', ... } }`，而非放行为可执行计划
