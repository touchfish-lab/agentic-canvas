## 1. OpenSpec 规格与轮次耗时汇总扩展

- [x] 1.1 创建并严格校验 `upgrade-execution-timeline-spotlight` OpenSpec 变更工件
- [x] 1.2 扩展 `summarizeEpisodeRecords` 计算单轮 `totalDurationMs` 与 `maxStepDurationMs`，并提供工具动作分类辅助函数

## 2. 纵向执行时间轴视图与三级画布聚光联动

- [x] 2.1 升级 `ExecutionLog.tsx`（`EpisodeExecutionGroup` 与 `RecordCard`），支持纵向时间轴节点、步骤耗时占比条、已撤回时间轴态，以及单步卡片/单元素胶囊悬停画布聚光联动
- [x] 2.2 新增 `src/app/styles/execution-timeline.css` 并在 `src/app/main.tsx` 引入（严格保持 8 套浅色/深色主题 `.exec-card` 不透明底色与 `.exec-ref` 对比度契约）

## 3. 测试验证与前后对照截图

- [x] 3.1 新增 `src/agent/panel/__tests__/execution-timeline-spotlight.test.tsx` 覆盖时间轴节点、耗时占比条、单步/单胶囊聚光递进与已撤回态回归测试，通过全量本地门禁并采集浅色/深色前后对照截图
