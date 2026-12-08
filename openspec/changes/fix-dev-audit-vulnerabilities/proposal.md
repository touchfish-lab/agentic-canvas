# 提案：修复 npm audit 与 Dependabot 报告的开发依赖安全漏洞

## Why

仓库 `package-lock.json` 中存在 9 项已知安全漏洞（`cross-spawn` critical、`zod` high、`@typescript-eslint/*` / `minimatch` moderate），均可通过无破坏性的 `npm audit fix` 升级补丁/次版本清除，且不影响生产运行时代码。

## What Changes

- 执行非破坏性 `npm audit fix`，将 `cross-spawn`（`7.0.6 → 7.1.2`）、`zod`（`4.6.5 → 4.6.7`）、`typescript-eslint` / `@typescript-eslint/*`（`8.71.1 → 8.75.0`）及 `minimatch`（`10.2.6 → 11.0.11`）更新至安全版本；
- 校验 `npm audit` 零漏洞且 ESLint / TypeScript / Vitest / 构建 / 评测门禁全部保持绿色。
