## Why
#325  修复健康胶囊误报标题/便签/分区底框孤立与漏报重叠空白，根治「交给 AI 修复」拉成 30% 一字横排及批删死锁
## What Changes
诊断与布局共用容器判定。连线稀少时不强制构建关系，修复优先保持语义。
## Capabilities
### New Capabilities
- workbench-diagnostics:  修复健康胶囊误报标题/便签/分区底框孤立与漏报重叠空白，根治「交给 AI 修复」拉成 30% 一字横排及批删死锁
## Impact


- 要新增或修改的文件 / 模块 / 接口：
  - `src/tools/insights/rule-engine.ts`、`src/tools/insights/diagnostics.ts`：
    - **豁免孤立节点误报**：① 画布顶部/底部独立说明文本与无连线大标题横幅（`type === 'text'` 或顶部宽标题条）；② 整图无连线或连线占比极低的自由便签墙/脑暴画布；③ 几何上包含 ≥ 2 个子元素的合法分区/泳道容器底框；
    - **精准区分重叠 vs 合法容器包含**：若大矩形在几何上完全或主体包裹子节点（面积 ≥ 子节点 `2.5×` 且处于底层），不视为 `overlapping-nodes`；但若该大矩形 Z 序盖在子节点之上，则报专门的遮挡告警；对同层节点边缘部分叠压（如场景 09 第 1/2 列交叠面积 > 阈值或边重叠 > `4px`）逐对准确检出，不漏报且按实际冲突对/簇计数；
    - **精准检出 `empty-shape`**：非容器型、且 `text.trim() === ''` 的空白矩形/圆形/菱形必须稳定检出为 `empty-shape`（豁免显式作为背景分组容器的大底框）；
    - **豁免合法回环/容器的 `hierarchy-disorder` 误报**：明确标注的业务回环（如“驳回 → 补充证据重新申诉”）不强迫拉成死板单向长条。
  - `src/app/App.tsx`（`onFixIssues` 发往 Agent 的修复指令构造）、`src/tools/builtin/arrange-elements.ts`、`src/agent/context/system-prompt.ts`：
    - 优化 `arrange_elements` 的分层/流程图自动排布：设定合理的纵横比与单行最大列宽（超过 4~5 步或分支较密时采用紧凑分层/多行折返或纵向主干 + 侧分支布局），严禁把 8+ 节点流程图拉成 30% 缩放超长一字横排；
    - 在 `onFixIssues` 修复指令中携带具体问题类型与约束：严禁为了消解“孤立”给便签墙或分区底框硬造无意义箭头，严禁进入“先建线再删线”死循环；对空白图形优先提示或清理，对重叠节点优先最小位移错开或语义聚类。
  - 对应单测：`src/tools/insights/__tests__/`、`src/tools/__tests__/`。
- 明确不做（non-goals）：
  - 不重复改造 `HealthCapsule.tsx` 可展开诊断面板 UI（该 UI 升级已由 #293 覆盖，且 #293 明确注明不改 `rule-engine.ts`，本 Issue 与 #293 完美互补、零冲突）；
  - 不改动 `src/shared/` 公共类型。

