/** 把 Harness 事件记录成 per-canvas AgentSession 事件;UI 不再单独存 thread。 */

import type { HarnessEvent, HarnessPlugin } from '../harness/types'
import type { AgentSession } from './session'

export class SessionRecorder implements HarnessPlugin {
  readonly name = 'session-recorder'
  private readonly session: AgentSession
  private readonly textByTurn = new Map<string, string>()

  constructor(session: AgentSession) {
    this.session = session
  }

  private flushText(turnId: string): void {
    const text = this.textByTurn.get(turnId) ?? ''
    if (text !== '') {
      this.session.append({ kind: 'assistant', turnId, text })
    }
    this.textByTurn.delete(turnId)
  }

  onEvent(event: HarnessEvent): void {
    switch (event.kind) {
      case 'turn-started':
        this.session.append({ kind: 'user', turnId: event.turnId, text: event.input })
        break
      case 'episode-started':
        this.session.append({
          kind: 'episode',
          turnId: event.turnId,
          episode: event.episode,
        })
        break
      case 'text-delta':
        this.textByTurn.set(event.turnId, (this.textByTurn.get(event.turnId) ?? '') + event.text)
        break
      case 'text-done':
        this.flushText(event.turnId)
        break
      case 'context-snapshot':
        this.session.append({
          kind: 'context',
          turnId: event.turnId,
          text: event.context.text,
          hash: event.context.hash,
          selectedIds: event.context.selectedIds,
          elementCount: event.context.elementCount,
          estimatedChars: event.context.estimatedChars,
          estimatedTokens: event.context.estimatedTokens,
        })
        break
      case 'compaction':
        this.session.append({
          kind: 'compaction',
          turnId: event.turnId,
          summary: event.summary,
          compactedMessages: event.compactedMessages,
          tokensBefore: event.tokensBefore,
          tokensAfter: event.tokensAfter,
        })
        break
      case 'tool-started':
        this.flushText(event.turnId)
        this.session.append({
          kind: 'tool-call',
          turnId: event.turnId,
          call: event.call,
          episode: event.episode,
        })
        break
      case 'tool-finished':
        this.session.append({
          kind: 'tool-result',
          turnId: event.turnId,
          call: event.call,
          result: event.result,
        })
        break
      case 'error':
        this.session.append({
          kind: 'error',
          turnId: event.turnId,
          message: event.error.message,
          retryable: event.error.retryable,
        })
        break
      case 'turn-finished':
        this.flushText(event.turnId)
        this.session.append({ kind: 'turn', turnId: event.turnId, status: 'finished' })
        this.session.flush()
        break
      case 'turn-failed':
        this.flushText(event.turnId)
        this.session.append({
          kind: 'error',
          turnId: event.turnId,
          message: event.message,
          retryable: true,
        })
        this.session.append({ kind: 'turn', turnId: event.turnId, status: 'failed' })
        this.session.flush()
        break
      case 'turn-aborted':
        this.flushText(event.turnId)
        this.session.append({ kind: 'turn', turnId: event.turnId, status: 'aborted' })
        this.session.flush()
        break
    }
  }
}
