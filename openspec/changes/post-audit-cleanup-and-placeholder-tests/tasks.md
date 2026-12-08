# 任务清单：post-audit-cleanup-and-placeholder-tests

> 关联 Issue：`#177`（承接 `#175` 事后 review 确定收尾项）· 负责人：`mengh04`

## 1. OpenSpec 规格先行

- [x] 1.1 创建 GitHub Issue `#177` 并从 `main` 切出分支 `chore/post-audit-cleanup-and-placeholder-tests`
- [x] 1.2 创建 `post-audit-cleanup-and-placeholder-tests` 四件工件并通过 `openspec validate post-audit-cleanup-and-placeholder-tests --strict`

## 2. 清理样式表重复块与文档过期计数

- [x] 2.1 删除 `src/app/styles/themes.css:1252-1327` 重复的第 8 节（保留 `:1175-1250` 唯一定义）
- [x] 2.2 修正 `AGENTS.md:84` 与 `docs/QA-AND-EVAL-FRAMEWORK.md:15` 残留的 `40 项` / `40/40（100%）` 计数并补充 F9 说明

## 3. 补齐 `placeholderColor.ts` 单元测试

- [x] 3.1 新增 `src/canvas/interactions/__tests__/placeholderColor.test.ts`，覆盖 `parseColor`、`contrastRatio`、`placeholderColorFor`（8 套预设、步进升透明度与两条回退分支）

## 4. 全量校验与交付

- [x] 4.1 本地通过 `openspec validate --all --strict`、`lint`、`format:check`、`typecheck`、`npm test`、`build`、`build:server`、`eval:mock`、`test:matrix` 及 `#143`/`#148` 真机 Playwright 用例
- [x] 4.2 勾选全部任务、确认 `src/shared/` 零改动、推送分支并创建关联 `#177` 的 PR
