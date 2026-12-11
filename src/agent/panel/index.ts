// src/agent/panel —— 对话面板(M1 任务 3.4、4.1~4.4):视图组件 + 装配依赖类型。
// 面板只依赖 shared 接口与注入回调(AgentPanelDeps,规格「Mock 模式装配」),
// Runtime 实现的替换与画布瞬态联动由组装层(src/app/assembly.ts)装配。
export * from './types'
export { AgentPanel } from './AgentPanel'
export {
  CanvasCommandBar,
  type ActiveContextRefsSnapshot,
  type CanvasCommandBarHandle,
  type CanvasCommandBarProps,
  type CommandBarTemplateItem,
} from './CanvasCommandBar'
export { LAUNCHER_PASTE_PROMPT_PREFIX } from './commandBarPrompt'
export { EpisodeExecutionGroup, ExecutionLog, LiveExecutionStatusRow } from './ExecutionLog'
export {
  deriveActiveTurnId,
  deriveLiveExecutionStatus,
  formatLiveExecutionStatus,
  summarizeEpisodeRecords,
  type EpisodeExecutionSummary,
  type LiveExecutionStatus,
} from './sessionView'
export { ModeSelect, type ModeOption, type ModeSelectProps } from './ModeSelect'
export {
  useAgentHarness,
  type UseAgentHarnessOptions,
  type UseAgentHarnessResult,
} from './useAgentHarness'
