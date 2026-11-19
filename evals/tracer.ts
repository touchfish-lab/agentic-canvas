/**
 * 基于 HarnessPlugin 的无侵入工作流轨迹采集器（evals/tracer.ts）。
 */

import type { ContextSnapshot } from '../src/agent/context/types'
import type { HarnessEvent, HarnessPlugin } from '../src/agent/harness/types'
import type { ToolCall } from '../src/shared/tool-protocol'
import type { RecordedToolStep, TrialTrajectory, TurnTrajectory } from './types'

interface MutableTurnDraft {
  readonly turnIndex: number
  readonly prompt: string
  readonly startedAt: number
  textChunks: string[]
  thinkingChunks: string[]
  toolSteps: RecordedToolStep[]
  pendingToolStarts: Map<string, { readonly call: ToolCall; readonly startedAt: number }>
  contextSnapshots: ContextSnapshot[]
  compactions: Array<{
    readonly summary: string
    readonly compactedMessages: number
    readonly tokensBefore: number
    readonly tokensAfter: number
  }>
  estimatedTokens: number
  failedMessage?: string
}

export class EvalTraceCollector implements HarnessPlugin {
  readonly name = 'eval-trace-collector'
  private readonly completedTurns: TurnTrajectory[] = []
  private current: MutableTurnDraft | null = null
  private nextTurnIndex = 0

  beginExpectedTurn(prompt: string): void {
    this.current = {
      turnIndex: this.nextTurnIndex,
      prompt,
      startedAt: Date.now(),
      textChunks: [],
      thinkingChunks: [],
      toolSteps: [],
      pendingToolStarts: new Map(),
      contextSnapshots: [],
      compactions: [],
      estimatedTokens: 0,
    }
    this.nextTurnIndex += 1
  }

  onEvent(event: HarnessEvent): void {
    const draft = this.current
    if (draft === null) return

    switch (event.kind) {
      case 'context-snapshot':
        draft.contextSnapshots.push(event.context)
        break
      case 'compaction':
        draft.compactions.push({
          summary: event.summary,
          compactedMessages: event.compactedMessages,
          tokensBefore: event.tokensBefore,
          tokensAfter: event.tokensAfter,
        })
        break
      case 'request':
        draft.estimatedTokens += event.estimatedTokens
        break
      case 'thinking-delta':
        draft.thinkingChunks.push(event.text)
        break
      case 'text-delta':
        draft.textChunks.push(event.text)
        break
      case 'tool-started':
        draft.pendingToolStarts.set(event.call.callId, {
          call: event.call,
          startedAt: Date.now(),
        })
        break
      case 'tool-finished': {
        const pending = draft.pendingToolStarts.get(event.call.callId)
        draft.pendingToolStarts.delete(event.call.callId)
        const durationMs =
          event.durationMs ??
          (pending !== undefined ? Math.max(0, Date.now() - pending.startedAt) : 0)
        draft.toolSteps.push({
          turnIndex: draft.turnIndex,
          call: event.call,
          result: event.result,
          durationMs,
        })
        break
      }
      case 'turn-failed':
        draft.failedMessage = event.message
        break
      case 'error':
        draft.failedMessage = event.error.message
        break
      default:
        break
    }
  }

  finalizeCurrentTurn(): TurnTrajectory {
    const draft = this.current
    if (draft === null) {
      throw new Error('EvalTraceCollector: 尚未调用 beginExpectedTurn')
    }
    const finished: TurnTrajectory = {
      turnIndex: draft.turnIndex,
      prompt: draft.prompt,
      responseText: draft.textChunks.join(''),
      thinkingText: draft.thinkingChunks.join(''),
      toolSteps: [...draft.toolSteps],
      contextSnapshots: [...draft.contextSnapshots],
      compactions: [...draft.compactions],
      estimatedTokens: draft.estimatedTokens,
      durationMs: Math.max(0, Date.now() - draft.startedAt),
      ...(draft.failedMessage !== undefined ? { failedMessage: draft.failedMessage } : {}),
    }
    this.completedTurns.push(finished)
    this.current = null
    return finished
  }

  buildTrajectory(): TrialTrajectory {
    const allToolCalls = this.completedTurns.flatMap((turn) => turn.toolSteps)
    const totalEstimatedTokens = this.completedTurns.reduce(
      (sum, turn) => sum + turn.estimatedTokens,
      0,
    )
    const totalDurationMs = this.completedTurns.reduce((sum, turn) => sum + turn.durationMs, 0)
    return {
      turns: [...this.completedTurns],
      allToolCalls,
      totalEstimatedTokens,
      totalDurationMs,
    }
  }
}
