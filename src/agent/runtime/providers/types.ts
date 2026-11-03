/** 真实 provider 适配层:与具体 SDK 解耦,transport 可注入用于测试/服务端代理。 */

import type { ToolCall, ToolDefinition } from '../../../shared/tool-protocol'

export interface ProviderToolCall {
  readonly callId: string
  readonly toolName: string
  readonly input: Readonly<Record<string, unknown>>
}

export type ProviderMessage =
  | { readonly role: 'user'; readonly content: string }
  | {
      readonly role: 'assistant'
      readonly content: string
      readonly toolCalls?: readonly ProviderToolCall[]
    }
  | {
      readonly role: 'tool'
      readonly toolCallId: string
      readonly content: string
      readonly isError?: boolean
    }

export interface ProviderStreamRequest {
  readonly model: string
  readonly messages: readonly ProviderMessage[]
  readonly tools: readonly ToolDefinition[]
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
