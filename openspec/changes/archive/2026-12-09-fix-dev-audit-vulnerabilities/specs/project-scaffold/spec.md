## ADDED Requirements

### Requirement: 仓库依赖锁文件不得残留可无损修复的已知安全漏洞
`package-lock.json` 中的直接与传递依赖 MUST 保持 `npm audit` 零已知漏洞状态（涵盖 `cross-spawn`、`zod` 与 `@typescript-eslint/*` 链路中的 `minimatch`），并在升级后通过全量 lint、类型检查、测试与构建门禁。

#### Scenario: 执行 npm audit 检查零漏洞
- **WHEN** 在仓库根目录运行 `npm audit`
- **THEN** 命令以退出码 `0` 结束并报告 `found 0 vulnerabilities`
