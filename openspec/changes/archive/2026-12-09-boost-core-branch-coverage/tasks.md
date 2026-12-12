# 任务清单：boost-core-branch-coverage

> 关联 Issue：`#184` · 负责人：`mengh04`

## 1. OpenSpec 规格先行

- [x] 1.1 创建跟踪 Issue `#184` 并从 `main` 切出分支 `test/boost-provider-config-and-middleware-coverage`
- [x] 1.2 创建 `boost-core-branch-coverage` 四件工件并通过严格校验

## 2. 补强单元测试覆盖

- [x] 2.1 扩展 `src/agent/harness/__tests__/middleware-steering-guards.test.ts`，将 `middleware.ts` 分支覆盖率提升至 100%
- [x] 2.2 扩展 `src/server/__tests__/provider-config.test.ts`，将 `provider-config.ts` 分支覆盖率提升至 >= 85%（实测 90.0%）

## 3. 全量校验与交付

- [x] 3.1 通过 `npm run test:gaps`、`openspec validate --all --strict`、`lint`、`format:check`、`typecheck`、`npm test`、`build`、`build:server`、`eval:mock`、`test:matrix`
- [x] 3.2 勾选全部任务、推送分支并创建 PR
