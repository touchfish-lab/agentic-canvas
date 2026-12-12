## REMOVED Requirements

### Requirement: E2E 功能追踪矩阵（36 项）、无头评测（36 题）与变异探针（8 个）闭环
**Reason**: 标题与正文绑定 36/36 旧计数，当前实现已为 69 项矩阵、35 题 Golden。
**Migration**: 由下方新增的「E2E 功能追踪矩阵、无头评测与变异探针闭环」需求承接，标题不再绑定计数。

## ADDED Requirements

### Requirement: E2E 功能追踪矩阵、无头评测与变异探针闭环
项目测试与评测基建 SHALL 全量覆盖 PR-A / PR-B / PR-C 新增能力并验证核心安全守卫可被测试断言击杀。

#### Scenario: 全量矩阵核验、无头评测与变异探针通过
- **WHEN** 运行 `npm run test:matrix`、`npm run test:e2e`、`npm run eval:mock`、`npm run eval:perturb` 与 `npx tsx scripts/audit-test-gaps.ts --mutate`
- **THEN** 功能矩阵覆盖达到 69/69（100%）、Chromium E2E 全部通过、35 题 Golden 与扰动评测全绿且零误伤率 100%、8 个变异探针 100% 击杀。

## MODIFIED Requirements

### Requirement: 8 套主题、炫彩展示页、专注无界模式与就地 AI 微调的真机 E2E 回归覆盖

真机 Playwright E2E 功能追踪矩阵（`e2e/helpers/feature-matrix.ts`）SHALL 覆盖 69 项用户可见核心能力，并通过 `npm run test:matrix` 强制校验 69/69（100%）映射绑定。

#### Scenario: 真机校验 8 套主题切换与导出保真、Showcase 往返与专注无界模式恢复

- **WHEN** 在独立生产宿主上运行 Playwright Chromium E2E（`@F2.8`、`@F2.9`、`@F2.10`）
- **THEN** 8 套主题预设切换同步更新根节点 `data-preset`、画布 SVG 背景色、真实导出 SVG 内容与跨刷新持久化；`?view=showcase` 与顶栏入口往返保留既有画布元素；专注无界模式支持按钮及快捷键切换并在退出时无损恢复右侧协作舱原有折叠态。

#### Scenario: 真机校验选中节点就地 AI 微调气泡闭环

- **WHEN** 在工作台选中画布图形节点并展开浮动工具条的就地 AI 微调气泡提交局部指令（`@F4.8`）
- **THEN** 微调气泡自动关闭，局部指令附带当前选中上下文送达右侧 Agent 面板并获得完整的 AI 响应。