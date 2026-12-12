# 归因染色改为按需透镜，支持悬停轮次 / 协作者临时高亮（#195）

## 背景与问题

依据 `docs/AI-CANVAS-LANDSCAPE-AND-ROADMAP.md` §4.2 与总览 issue `#190`，常态化开启「我 / AI / 队友」三方归因染色会把画布切成拼贴色块，破坏视觉一体感，也削弱人对作品的心理所有权；归因更适合作为审阅期按需开启的透镜。当前 `loadAttributionEnabled()` 在无存储值时返回 `true`，冷启动即在画布上铺满归因角标与右上角图例；想要临时核对某轮改动的落点，只能把整个透镜打开再关掉。

## 目标与变更内容

- **透镜默认关闭**：`src/app/App.tsx` 的 `loadAttributionEnabled` 无存储值 / 存储不可用时返回 `false`；沿用既有本地存储键与显式开启后的跨刷新记忆，顶栏 `attribution-toggle-btn` 文案改为「归因透镜」并给出用途 tooltip。
- **新增瞬态高亮叠加层**：`CanvasView` 增加 `transientHighlight?: { ids, origin }` prop，作为独立于透镜开关的叠加层；用 `ATTRIBUTION_PALETTE` 的既有 origin 配色描出受影响元素外环，并弱化其余元素；叠加层不进入画布 Store、不改归因数据模型、不参与 SVG / PNG 导出。
- **三类悬停来源**：
  - 「对话与审计」抽屉里执行记录的轮次分组头（`ExecutionLog`）与操作时间线卡片（`AuditTimeline`）：hover / 键盘 focus 时高亮该轮 / 该条目的 `affectedIds`；
  - 协同浮层的协作者头像与协作者列表行：hover 时高亮该 `actorId` 最近修改过的元素；
  - 离开或失焦即清除高亮，且不改变既有选中 / 聚焦 / 平移语义。
- **清理旧交互与用例**：依赖「默认染色」的旧单测与 E2E 改为显式开启透镜或直接删除；新增透镜默认态与瞬态高亮冒烟用例并登记到功能追踪矩阵。

## 非目标（Non-goals）

- 不改归因数据模型（`origin` / `actorId` / `episode` / `ElementAttribution`）、归因事务流与审计轨迹；
- 不加顶栏轮次滑块、不加新快捷键（`Alt` 已用于拖动时临时关闭吸附）；
- 不改 `src/shared/` 公共类型、不需要三人同意小 PR；
- 不改统一画布指令栏、执行前预览、抽屉外壳等其它重构子任务。
