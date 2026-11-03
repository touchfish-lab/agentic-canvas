/** 真实 provider 适配层:与具体 SDK 解耦,transport 可注入用于测试/服务端代理。 */

import type { AgentHistoryMessage, AgentHistoryToolCall } from '../../../shared/agent-runtime'
import type { ToolCall, ToolDefinition } from '../../../shared/tool-protocol'

export type ProviderToolCall = AgentHistoryToolCall

export type ProviderMessage = AgentHistoryMessage

export interface ProviderStreamRequest {
  readonly model: string
  readonly messages: readonly ProviderMessage[]
  readonly tools: readonly ToolDefinition[]
  readonly system?: string
  readonly signal?: AbortSignal
}

export type ProviderStreamEvent =
  | { readonly kind: 'text-delta'; readonly text: string }
  | { readonly kind: 'tool-call'; readonly call: ToolCall }
  | { readonly kind: 'done' }

export interface ProviderAdapter {
  readonly id: 'openai-compatible' | 'anthropic'
  stream(request: ProviderStreamRequest): AsyncIterable<ProviderStreamEvent>
}

export interface ProviderTransport {
  (url: string, init: RequestInit): Promise<Response>
}
