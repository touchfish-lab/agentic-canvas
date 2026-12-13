## Context

`ExecutionLog` 受 `#197`（运行中唯一瞬态单行 `exec-live-status`、完成后默认折叠 `exec-episode-summary`）、`#163`（完整结果默认折叠在 `details.exec-result`，`.exec-refs` 排在 `exec-result-toggle` 之前，未翻译内部工具名保持原样）、`#146`（点击 `button.exec-ref[title]` 居中并高亮画布元素）以及 `#143`（8 套浅色/深色预设下 `.exec-card` 不透明实底与 `.exec-ref` 对比度达标）多条回归红线共同约束。

## Goals / Non-Goals

- **Goals**：
  - 在 100% 保持上述既有 DOM 结构、状态文案与对比度契约的前提下，将展开态执行明细升级为高可读的纵向时间轴，并打通「轮次级 → 单步级 → 单元素级」三级递进画布聚光体验。
- **Non-Goals**：
  - 不修改 `src/shared/` 公共类型。
  - 不改变运行中 `exec-live-status` 的单行文案格式与完成后默认折叠行为。
  - 不更改 `.exec-ref` 的既有配色选择器与 `title={id}` 定位属性。

## Decisions

1. **纯装饰时间轴节点与耗时占比条（零按钮顺序干扰）**：
   - 时间轴左侧轨道通过 `.exec-episode-cards` 伪元素绘制；步骤序号圆点（`span.exec-timeline-node`）、动作类别标签（`span.exec-tool-category`）与底部耗时占比条（`div.exec-duration-bar-track`）均使用非 `<button>` 元素并标注 `aria-hidden="true"`，确保 `.exec-card` 内第一组按钮恒为 `div.exec-refs > button.exec-ref`，且 `.exec-status` 与 `.exec-duration` 的精确文本（`成功|失败|执行中`、`${ms} ms`）分毫不变。
2. **三级递进瞬态聚光（Episode → Step Card → Element Chip）**：
   - `EpisodeExecutionGroup` 将 `origin`（`episodeHighlight.origin`）及 `onTransientHighlight` / `onTransientFocus` / `onTransientBlur` 下传给 `RecordCard`。
   - 鼠标进入 `.exec-card` 上报该步 `affectedIds`；鼠标进入内层 `button.exec-ref` 时覆盖上报单元素 `[id]`，离开 `button.exec-ref` 但仍在同一 `.exec-card` 内时平滑恢复该步 `affectedIds`，离开 `.exec-card` 时上报空数组清空聚光。

## Risks / Trade-offs

- **零耗时或恢复记录的占比条兜底**：历史恢复记录若未持久化 `durationMs`，不渲染耗时占比条与总耗时胶囊，避免显示 `0 ms` 噪音。
