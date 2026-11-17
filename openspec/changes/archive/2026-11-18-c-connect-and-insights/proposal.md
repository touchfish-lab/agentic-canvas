# Proposal

## Why

对照 `docs/TEAM_PLAN.md` 中成员 C 的 M3 与 M4 职责范围，当前内置工具仍缺少连接画布既有元素的 `connect_elements` 能力、离线纯规则画布健康检测引擎（组 4 主动发现问题并提出建议）与 `inspect_canvas` 只读工具，同时需要交付系统化描述工具协议、安全边界与规则引擎的 C 线主笔文档 `docs/TOOLS-AND-SAFETY.md`。

## What Changes

- 新增内置写工具 `connect_elements`（`src/tools/builtin/connect-elements.ts`）：支持批量连接画布中已有的可见元素，自动推导四向正交锚点或保留显式锚点，校验禁止自环、悬挂引用、指向 `connector`/`scene` 与重复冗余连线，单事务原子写入并支持 `dryRun` 计划产出；
- 新增离线纯规则画布健康检测引擎（`src/tools/insights/rule-engine.ts`）与只读工具 `inspect_canvas`（`src/tools/builtin/inspect-canvas.ts`）：复用 `src/shared/geometry` 识别孤立节点、重复内容、层级与流向混乱、重叠遮挡、空白图形五类问题，隔离同一 `sceneId` 内部受控模板元素以避免误报，输出健康评分、问题元素列表及推荐修复工具建议；
- 接入 `src/tools/builtin/index.ts`、`src/tools/index.ts` 与 `src/agent/context/render.ts` 工具选择说明；
- 新增单元测试与协作撤销集成测试（`connect-elements.test.ts`、`rule-engine.test.ts`、`c-workflow-undo.integration.test.ts`）；
- 新建 C 线交付文档 `docs/TOOLS-AND-SAFETY.md`。

## Capabilities

### New Capabilities

- `canvas-rule-engine`: 纯规则画布结构健康检测引擎与 `inspect_canvas` 只读诊断工具。

### Modified Capabilities

- `canvas-tools`: 补充 `connect_elements` 批量连接已有可见元素的校验规则、锚点推导与 `dryRun` 行为。

## Impact

- 关联 Issue：#90
- 代码：`src/tools/builtin/connect-elements.ts`、`src/tools/builtin/inspect-canvas.ts`、`src/tools/insights/rule-engine.ts`、`src/tools/insights/index.ts`、`src/tools/builtin/index.ts`、`src/tools/index.ts`、`src/agent/context/render.ts`
- 文档：`docs/TOOLS-AND-SAFETY.md`
- 非目标：严格保持 `src/shared/` 零改动；不修改 `README.md` 与 `docs/AGENT-ARCHITECTURE.md`（由其他子系统线独立统稿）。
