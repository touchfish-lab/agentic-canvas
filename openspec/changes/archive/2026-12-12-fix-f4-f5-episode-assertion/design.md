# Design

## Context

见 proposal.md 的 Why。`src/agent/panel/ExecutionLog.tsx` 自 #197 起以 `EpisodeExecutionGroup` 承载按轮折叠：`exec-episode-summary` 带 `data-expanded`，正常轮次默认 `false`；`RecordCard` 里 `exec-result`（`exec-result-toggle` / `exec-result-body`）与 `.exec-params > summary` 都是原生 `details`，默认折叠。`toolResultEcho.ts` 的 `toolResultText` 把成功结果的 `summary` 作为「查看结果」正文；`arrange-elements.ts` 产出 `已按 column 整理 N 个元素`。`useAgentHarness.ts` 的 `INPUT_SUMMARY_LIMIT=120` 会截断含 4 个 ID 的 `arrange_elements` 入参 JSON，因此 `"layout":"column"` 不一定在入参摘要里。`arrange-elements.ts` 的 `columns=1` 布局把目标元素排成同一 x、递增 y。

约束：只改 E2E 断言与必要的 helper 等待逻辑；真机 Playwright 仅在 PR CI 运行，本地不跑；注释中文、术语与标识符英文。

## Goals / Non-Goals

**Goals:**
- 用「状态稳定 → 显式展开 → 结构化断言」替代宽泛英文子串断言，且断言强度不降低。
- 把等待/展开逻辑收敛到 `e2e/helpers/workbench.ts`，避免用固定睡眠掩盖异步竞态。
- 用离线单测固定「折叠态 / 展开态 / 结果原文」契约，使断言与组件 DOM 契约同步演进。

**Non-Goals:**
- 不改 `src/shared/`、`src/agent/runtime/mock-planner.ts`、内置工具、`ExecutionLog.tsx`、`sessionView.ts`、`useAgentHarness.ts` 等产品行为。
- 不猜测性排查失败日志里的「11/31 次工具调用」异常计数与第三轮点击后疑似折叠态（无 trace 工件、同 sha 有成功 run，记为后续排查项）。
- 不调整 CI 工作流、Playwright 配置或功能矩阵条目数。

## Decisions

### D1. 按摘要文本定位目标轮次、核对 `data-expanded` 再条件展开

新增 helper `expandEpisodeSummary(page, episodeText)`：用 `filter({ hasText: episodeText })` 按摘要自带的「`N 次工具调用 · 影响 M 个元素`」定位整理轮次并 `toHaveCount(1)` 等待其落定；随后对目标摘要 `await expect(summary).toHaveAttribute('data-expanded', /^(true|false)$/)` 做状态稳定检查，仅当为 `false` 时点击，再断言变为 `true`。只读问答轮次不产生工具记录，故不写死全局摘要数量；首个 PR CI run 48813214163 的 `Expected: 3 / Received: 2` 即该假设的实证反例。

备选 1：全局 `toHaveCount(expectedCount)` + 索引（首次实现）—— 只读问答轮次不产生执行记录摘要，硬编码 3 会在 CI 上稳定停在 2，已由 run 48813214163 证伪。备选 2：直接 `.last().click()`（#207 原实现）—— 点击摘要空白处会 toggle，但摘要右侧「撤回此轮」按钮、已完成轮次变为展开态、或目标轮次尚未渲染时 `.last()` 会指向上一轮，无法稳定保证目标轮次展开（失败日志中「11/31 次工具调用」与点击后似折叠态即此类竞态表征）。固定睡眠同样被排除。

### D2. 结果原文与入参分开显式展开，以结果原文为主判据

定位到整理轮次的 `exec-episode-cards` 后：断言 `.exec-card` 中 `arrange_elements` 可见；断言 `.exec-ref` 数量为 4；点开 `exec-result-toggle` 后对 `exec-result-body` 用 `toHaveText('已按 column 整理 4 个元素')`（或同等精确匹配）断言；点开 `.exec-params > summary` 后，把 `pre[aria-label="入参摘要"]` 文本作为可选补充证据，允许 `"layout":"column"` 因截断缺失，但整体断言要求「结果原文精确命中」或「入参精确命中」至少一处成立，且不依赖整个 workbench 的文本扫描。

备选：保留 `toContainText('column')` 只把作用域收到卡片内 —— 仍可被工具名、入参或无关文本满足，强度不足以证明「column 布局生效」，故不采用；也不采用只断言卡片可见的弱断言。

### D3. 画布坐标结构化断言作为行为证据

用 `page.locator('.canvas-frame svg g[data-element-id]')` 的 `evaluateAll` 读取受影响元素首个带坐标的主体节点：文本为 `foreignObject`、矩形为 `rect`、菱形等为 `polygon`（首个 `points` 顶点）、椭圆为 `ellipse` 的 `cx/cy`；跳过带 `data-role` 的 LOD 命中层、高亮/聚焦环与归因徽章。断言 4 个坐标均为有限数、`x` 全部相同（容差 1）、`y` 两两不同且严格递增。首个 PR CI run 48816257453 中文本标题无 `rect` 导致读数为 `NaN`，按渲染层固有属性补齐。这样即便结果文案未来调整，用例仍验证纵向排列确实发生；坐标从 DOM 属性读取，不写死绝对数值。

备选：只断言引用 Chip 数量 —— 不能证明版面整理生效，故作为附加断言而非唯一判据。

### D4. 离线单测守卫断言契约

新增一个 vitest 单测文件，用 `render` + `fireEvent` 在 `EpisodeExecutionGroup` / `RecordCard` 级别构造一条 `arrange_elements` 成功记录（结果 `summary: '已按 column 整理 4 个元素'`、4 个 `affectedIds`），断言：默认 `data-expanded="false"`、无 `.exec-card`；展开摘要后 `.exec-card` 与 4 个 `.exec-ref` 可见、`exec-result` 未 open；点开「查看结果」后正文精确为上述结果原文；`.exec-params` 的入参摘要可独立展开。该单测不触碰产品代码，给 E2E 断言选择提供可执行的契约依据。

备选：仅靠 E2E CI —— 本地禁止真机 E2E，失败反馈周期长且无法证明折叠契约，故补离线单测。

## Risks / Trade-offs

- [只读轮次不产生摘要、目标轮次未完成时 `.last()` 命中上一轮 / 运行状态节点] → 用摘要文本 `filter` + `toHaveCount(1)` 与 `data-expanded` 两阶段状态等待，不用全局计数或索引盲点（run 48813214163 实证）。
- [入参摘要被 120 字符截断，无 `"layout":"column"`] → 结果原文为必选精确断言，入参只作补充证据。
- [4 个受影响元素含文本、图形混合且渲染主体各异] → 以引用 Chip 的 `title` 作为元素 ID 集合，按渲染层固有节点（`foreignObject` / `rect` / `ellipse` / `polygon`）读坐标并显式断言均为有限数；跳过带 `data-role` 的装饰层。
- [主会话期间 main 前进] → 重做三方合并预演、按最终 @F 项数核对矩阵、重跑非真机门禁与新 head 的 CI/复核。
