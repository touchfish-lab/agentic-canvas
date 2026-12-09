# 任务清单：fix-dev-audit-vulnerabilities

> 关联 Issue：`#182` · 负责人：`mengh04`

## 1. OpenSpec 规格先行

- [x] 1.1 创建跟踪 Issue `#182` 并从 `main` 切出分支 `chore/fix-dev-audit-vulnerabilities`
- [x] 1.2 创建 `fix-dev-audit-vulnerabilities` 四件工件并通过严格校验

## 2. 执行无损安全依赖更新

- [x] 2.1 执行 `npm audit fix` 更新 `package-lock.json`，确认 `npm audit` 为 0 漏洞且无业务代码改动

## 3. 全量校验与交付

- [x] 3.1 本地通过 `openspec validate --all --strict`、`npm audit`、`lint`、`format:check`、`typecheck`、`npm test`、`build`、`build:server`、`eval:mock`、`test:matrix`
- [x] 3.2 勾选全部任务、推送分支并创建 PR
