/** 真实 provider 适配层:与具体 SDK 解耦,transport 可注入用于测试/服务端代理。 */

import type {
  AgentHistoryMessage,
  AgentHistoryThinkingBlock,
  AgentHistoryToolCall,
} from '../../../shared/agent-runtime'
import type { ToolCall, ToolDefinition } from '../../../shared/tool-protocol'

export type ProviderToolCall = AgentHistoryToolCall

export type ProviderMessage = AgentHistoryMessage

export type ProviderThinkingBlock = AgentHistoryThinkingBlock

/** 模型思考强度档位(由前端调节并透传至各供应商协议) */
export type ThinkingEffort = 'none' | 'low' | 'high' | 'max'

/** 画布写入权限模式：edit 允许调用读写工具，ask 物理裁剪写工具并阻断一切写入 */
export type CanvasWriteMode = 'edit' | 'ask'

export interface CanvasWriteModeOption {
  readonly value: CanvasWriteMode
  readonly label: string
  readonly description: string
}

export const CANVAS_WRITE_MODE_OPTIONS: readonly CanvasWriteModeOption[] = [
  { value: 'edit', label: 'Agent 编辑', description: '可读写画布，改动附带真实事务回执与按轮撤回' },
  { value: 'ask', label: 'Ask 只读', description: '物理移除所有写工具，仅允许分析、检索与问答' },
]

export interface ThinkingEffortOption {
  readonly value: ThinkingEffort
  readonly label: string
  readonly description: string
}

export const THINKING_EFFORT_OPTIONS: readonly ThinkingEffortOption[] = [
  { value: 'none', label: '不思考', description: '直接输出与调用工具，响应最快' },
  { value: 'low', label: '低', description: '轻量思考，兼顾规划与速度' },
  { value: 'high', label: '高', description: '深度推理，适合复杂结构与逻辑' },
  { value: 'max', label: '最高', description: '充分推演复杂架构与多步规划' },
]

export interface ProviderStreamRequest {
  readonly model: string
  readonly messages: readonly ProviderMessage[]
  readonly tools: readonly ToolDefinition[]
  readonly system?: string
  readonly signal?: AbortSignal
  readonly thinkingEffort?: ThinkingEffort
}

export type ProviderStreamEvent =
  | { readonly kind: 'thinking-delta'; readonly text: string }
  | {
      readonly kind: 'thinking-meta'
      readonly toolCallIds: readonly string[]
      readonly reasoningContent?: string
      readonly signature?: string
      readonly thinkingBlocks?: readonly ProviderThinkingBlock[]
    }
  | { readonly kind: 'text-delta'; readonly text: string }
  | {
      readonly kind: 'tool-call-args-delta'
      readonly callId: string
      readonly toolName: string
      readonly delta: string
      readonly partialJson: string
    }
  | { readonly kind: 'tool-call'; readonly call: ToolCall }
  | { readonly kind: 'done' }

export interface ProviderAdapter {
  readonly id: 'openai-compatible' | 'anthropic'
  stream(request: ProviderStreamRequest): AsyncIterable<ProviderStreamEvent>
}

export interface ProviderTransport {
  (url: string, init: RequestInit): Promise<Response>
}
