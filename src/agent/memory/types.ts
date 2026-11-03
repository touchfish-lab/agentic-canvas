/** Loop memory 的原始记录:append-only,UI/上下文从记录派生。 */

import type { ToolCall, ToolExecutionResult } from '../../shared/tool-protocol'

export type LoopMemoryRecord =
  | {
      readonly kind: 'user'
      readonly turnId: string
      readonly text: string
      readonly at: number
    }
  | {
      readonly kind: 'assistant'
      readonly turnId: string
      readonly text: string
      readonly at: number
    }
  | {
      readonly kind: 'tool-call'
      readonly turnId: string
      readonly call: ToolCall
      readonly at: number
    }
  | {
      readonly kind: 'tool-result'
      readonly turnId: string
      readonly callId: string
      readonly result: ToolExecutionResult
      readonly at: number
    }
  | {
      readonly kind: 'episode'
      readonly turnId: string
      readonly episode: string
      readonly at: number
    }

export interface LoopMemory {
  append(record: LoopMemoryRecord): void
  records(): readonly LoopMemoryRecord[]
  clear(): void
}
