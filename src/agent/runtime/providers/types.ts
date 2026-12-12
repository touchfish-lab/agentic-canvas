/** 真实 provider 适配层:与具体 SDK 解耦,transport 可注入用于测试/服务端代理。 */

import type { AgentHistoryMessage, AgentHistoryToolCall } from '../../../shared/agent-runtime'
import type { ToolCall, ToolDefinition } from '../../../shared/tool-protocol'

export type ProviderToolCall = AgentHistoryToolCall

export type ProviderMessage = AgentHistoryMessage

/** 模型思考强度档位(由前端调节并透传至各供应商协议) */
export type ThinkingEffort = 'none' | 'low' | 'high' | 'max'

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
