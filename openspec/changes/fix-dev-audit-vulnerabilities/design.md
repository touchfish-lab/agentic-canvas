# 设计说明：fix-dev-audit-vulnerabilities

- 仅使用标准 `npm audit fix`（绝不使用 `--force`），更新 `package-lock.json` 中受影响传递依赖至修复版本；
- 由于 `@typescript-eslint/*` 升级至 `8.75.0`，必须执行完整 `npm run lint`、`npm run typecheck`、`npm test`、`npm run build` 与 `npm run build:server` 确认无新增规则冲突或类型回归；
- 零业务源码与 `src/shared/` 改动。
