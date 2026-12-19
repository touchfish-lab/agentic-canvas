# 测试与评测

[本次验证记录](VERIFICATION.md)列出本次实测数字。[CI 工作流](../.github/workflows/ci.yml)和 [npm 脚本](../package.json)定义持续运行的检查。

## 从零复跑

```sh
npm ci
npx playwright install chromium
npm run verify
```

Linux 缺系统依赖时可用 `npx playwright install --with-deps chromium`。`verify` 依次执行下表各组，浏览器使用独立服务端。首次运行前确认没有在该终端设置付费测试变量 `REAL_PROVIDER_BASE_URL`。检查环境要求见[运行指南](SETUP.md)。

| 顺序 | 命令 | 看什么 |
| --- | --- | --- |
| 1 | `npm run lint`、`npm run format:check`、`npm run typecheck` | ESLint、Prettier 和前端、服务端、QA 三份类型检查 |
| 2 | `npm run test:docs` | [脚本](../scripts/check-docs.ts)检查主页、协作规范、当前指南和历史索引的 Markdown 本地路径与 npm 脚本名。跳过题面和历史正文，不验证外站和页内锚点 |
| 3 | `npm test` | Vitest 的 Node、jsdom、fast-check 属性测试。默认跳过需真实供应商的[受控测试](../src/app/__tests__/real-provider.e2e.test.tsx) |
| 4 | `npm run eval:mock` | [无头运行器](../evals/runner.ts)执行 35 道确定性题目，结合[评分器](../evals/graders.ts)检查工具和终态 |
| 5 | `npm run build`、`npm run build:server` | 分别产出 `dist/` 和 `build/server/` |
| 6 | `npm run test:matrix` | 检查[功能矩阵](../e2e/helpers/feature-matrix.ts)中 70 项的用例标记。它只核对映射，实际执行看第 8 步 |
| 7 | `npm run test:receipts` | 用[归档样本](../openspec/changes/archive/2026-12-19-verify-canvas-edit-receipts/)检查回执事实与断网 Chromium 回放。需要两端构建及浏览器 |
| 8 | `npx playwright test` | 实际运行[浏览器用例](../e2e/specs/)。单独复跑可用 `npm run test:e2e`，会重新构建 |

[Playwright 配置](../playwright.config.ts)默认使用 4173 端口、内存数据库和独立配置路径，端口占用时可设置 `E2E_PORT`。失败时先查看对应测试标题与 trace，再用 `npx playwright show-report` 查看最近一次报告。

## 额外检查

- `npm run eval:perturb` 执行 105 道[扰动题](../evals/perturb.ts)。离线分数反映确定性规划器及执行链路，另一种模型需要单独验证。
- `npm run test:coverage` 生成 V8 覆盖率。`npm run test:gaps -- --refresh` 刷新覆盖率并执行 [9 项定向变异探针](../scripts/audit-test-gaps.ts)。只执行探针可加 `--mutate-only`。探针会暂时改写目标源文件，请在干净副本单独运行，结束后核对差异。
- `npx -y @fission-ai/openspec@1.14.0 validate --all --strict` 检查主规格和当前变更。归档前后另行检查任务勾选、要求覆盖和合并顺序。
- `npm audit --registry=https://registry.npmjs.org` 核对公开注册表当时公布的依赖告警。依赖审计与运行行为测试分别记录。

## 联网验收

先按[现场验收](ACCEPTANCE.md)检查真实模型与画布。如果需要自动化真机模型测试，先配置本机同源代理，给受控测试提供 `REAL_PROVIDER_BASE_URL` 和 `REAL_PROVIDER_MODEL`，再单独运行 `npm test -- src/app/__tests__/real-provider.e2e.test.tsx`。批量在线评测前先阅读 [CLI](../evals/cli.ts) 的供应商参数与用例范围。两者都可能产生费用。仅分享脱敏结果。
