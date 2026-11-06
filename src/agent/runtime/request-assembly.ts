/** provider 无关的 request 组装:system + tools + messages + trace 元数据。 */

import type { AgentHistoryMessage } from '../../shared/agent-runtime'
import type { ToolDefinition } from '../../shared/tool-protocol'
import { estimateJsonTokens, estimateTokens, type TokenBudget } from '../context/tokens'

export interface RequestAssemblyInput {
  readonly provider: string
  readonly model: string
  readonly system?: string
  readonly messages: readonly AgentHistoryMessage[]
  readonly tools: readonly ToolDefinition[]
  readonly contextHash?: string
  readonly budget: TokenBudget
}

export interface RequestAssembly {
  readonly provider: string
  readonly model: string
  readonly system?: string
  readonly messages: readonly AgentHistoryMessage[]
  readonly tools: readonly ToolDefinition[]
  readonly toolNames: readonly string[]
  readonly contextHash?: string
  readonly estimatedTokens: number
  readonly contextWindow: number
  readonly outputTokens: number
}

export function assembleRequest(input: RequestAssemblyInput): RequestAssembly {
  const estimatedTokens =
    (input.system === undefined ? 0 : estimateTokens(input.system)) +
    estimateJsonTokens(input.tools) +
    input.messages.reduce((sum, message) => {
      let tokens = estimateTokens(message.content)
      if (message.role === 'assistant' && message.toolCalls !== undefined) {
        tokens += estimateTokens(JSON.stringify(message.toolCalls))
      }
      return sum + tokens
    }, 0)

  return {
    provider: input.provider,
    model: input.model,
    ...(input.system === undefined ? {} : { system: input.system }),
    messages: input.messages,
    tools: input.tools,
    toolNames: input.tools.map((tool) => tool.name),
    ...(input.contextHash === undefined ? {} : { contextHash: input.contextHash }),
    estimatedTokens,
    contextWindow: input.budget.contextWindow,
    outputTokens: input.budget.outputTokens,
  }
}
