## ADDED Requirements

### Requirement: 8 套主题、炫彩展示页、专注无界模式与就地 AI 微调的真机 E2E 回归覆盖

真机 Playwright E2E 功能追踪矩阵（`e2e/helpers/feature-matrix.ts`）SHALL 覆盖 40 项用户可见核心能力（在原有 36 项基础上新增 `F2.8`、`F2.9`、`F2.10` 与 `F4.8`），并通过 `npm run test:matrix` 强制校验 40/40（100%）映射绑定。

#### Scenario: 真机校验 8 套主题切换与导出保真、Showcase 往返与专注无界模式恢复

- **WHEN** 在独立生产宿主上运行 Playwright Chromium E2E（`@F2.8`、`@F2.9`、`@F2.10`）
- **THEN** 8 套主题预设切换同步更新根节点 `data-preset`、画布 SVG 背景色、真实导出 SVG 内容与跨刷新持久化；`?view=showcase` 与顶栏入口往返保留既有画布元素；专注无界模式支持按钮及快捷键切换并在退出时无损恢复右侧协作舱原有折叠态。

#### Scenario: 真机校验选中节点就地 AI 微调气泡闭环

- **WHEN** 在工作台选中画布图形节点并展开浮动工具条的就地 AI 微调气泡提交局部指令（`@F4.8`）
- **THEN** 微调气泡自动关闭，局部指令附带当前选中上下文送达右侧 Agent 面板并获得完整的 AI 响应。
