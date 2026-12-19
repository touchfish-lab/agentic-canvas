/** 把 Harness 事件记录成 per-canvas AgentSession 事件;UI 不再单独存 thread。 */

import type { HarnessEvent, HarnessPlugin } from '../harness/types'
import { LIVE_STEER_PREFIX } from '../runtime/providers/runtime'
import { appliedTransactions, stopMessage } from './interruption'
import { visibleReply } from './visibleReply'
import type { AgentSession } from './session'

export class SessionRecorder implements HarnessPlugin {
  readonly name = 'session-recorder'
  private readonly session: AgentSession
  private readonly textByTurn = new Map<string, string>()
  private readonly thinkingByTurn = new Map<string, string>()
  private readonly thinkingStartedAtByTurn = new Map<string, number>()

  constructor(
    session: AgentSession,
    private readonly selection?: () => readonly string[],
  ) {
    this.session = session
  }

  private flushThinking(turnId: string): void {
    const text = visibleReply(this.thinkingByTurn.get(turnId) ?? '')
    const startedAt = this.thinkingStartedAtByTurn.get(turnId)
    const durationMs = startedAt === undefined ? undefined : Math.max(0, Date.now() - startedAt)
    if (text !== '') {
      this.session.append({
        kind: 'thinking',
        turnId,
        text,
        ...(durationMs === undefined ? {} : { durationMs }),
      })
    }
    this.thinkingByTurn.delete(turnId)
    this.thinkingStartedAtByTurn.delete(turnId)
  }

  private flushText(turnId: string): void {
    const text = visibleReply(this.textByTurn.get(turnId) ?? '')
    if (text !== '') {
      this.session.append({ kind: 'assistant', turnId, text })
    }
    this.textByTurn.delete(turnId)
  }

  private active?: string
  private detached = false

  // 切走画布时不能等待上游响应，也不能让迟到的取消/成功事件覆盖已落盘的终态。
  detach(): void {
    const turnId = this.active
    if (!turnId) return
    this.detached = true
    this.active = undefined
    this.endEarly(turnId, '切换画布，生成已中断', 'interrupted')
  }

  private endEarly(
    turnId: string,
    reason: string,
    status: 'aborted' | 'interrupted' | 'failed',
    stopReason?: 'max_duration' | 'aborted',
  ) {
    // 仅仍挂载的会话提交已展示的文本，切换画布时不把未完成的片段存成最终回复。
    if (!this.detached) {
      this.flushThinking(turnId)
      this.flushText(turnId)
    }
    this.session.append({
      kind: 'error',
      turnId,
      message: stopMessage(this.session.events(), turnId, reason),
      retryable: true,
    })
    this.session.append({ kind: 'turn', turnId, status, ...(stopReason ? { stopReason } : {}) })
    this.session.flush()
  }

  onEvent(event: HarnessEvent): void {
    if (this.detached) return
    if (event.kind === 'turn-started') this.active = event.turnId
    if (
      event.kind === 'turn-aborted' ||
      event.kind === 'turn-finished' ||
      event.kind === 'turn-failed'
    )
      this.active = undefined
    switch (event.kind) {
      case 'turn-started': {
        // 重试沿用上一轮输入:再写一条 user 会让界面与 provider 历史都出现重复用户消息
        if (event.retry !== true) {
          this.session.append({
            kind: 'user',
            turnId: event.turnId,
            text: event.input,
            ...(event.mentionedIds === undefined ? {} : { mentionedIds: event.mentionedIds }),
            ...(event.images === undefined ? {} : { images: event.images }),
          })
        }
        // 与用户消息一起落盘。重试没有新消息，也要在首个上下文或工具事件前保存选区。
        if (this.selection) {
          this.session.append({
            kind: 'selection',
            turnId: event.turnId,
            selectedIds: this.selection(),
          })
        }
        this.session.flush()
        break
      }
      case 'episode-started':
        this.session.append({
          kind: 'episode',
          turnId: event.turnId,
          episode: event.episode,
        })
        break
      case 'thinking-delta':
        if (!this.thinkingStartedAtByTurn.has(event.turnId)) {
          this.thinkingStartedAtByTurn.set(event.turnId, Date.now())
        }
        this.thinkingByTurn.set(
          event.turnId,
          (this.thinkingByTurn.get(event.turnId) ?? '') + event.text,
        )
        break
      case 'thinking-done':
        this.flushThinking(event.turnId)
        break
      case 'text-delta':
        this.flushThinking(event.turnId)
        this.textByTurn.set(event.turnId, (this.textByTurn.get(event.turnId) ?? '') + event.text)
        break
      case 'text-done':
        this.flushText(event.turnId)
        this.session.flush()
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
      case 'request':
        this.session.append({
          kind: 'request',
          ...(event.repair ? { repair: event.repair } : {}),
          turnId: event.turnId,
          provider: event.provider,
          model: event.model,
          toolNames: event.toolNames,
          ...(event.contextHash === undefined ? {} : { contextHash: event.contextHash }),
          estimatedTokens: event.estimatedTokens,
          contextWindow: event.contextWindow,
          outputTokens: event.outputTokens,
          ...(event.step === undefined ? {} : { step: event.step }),
        })
        break
      case 'compaction': {
        // durable checkpoint: 本轮之前的原始事件仍保留,但后续派生历史从 summary 开始
        const compactionId =
          typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `compaction-${Date.now()}`
        const shadowedEventIds = this.session
          .events()
          .filter((entry) => entry.turnId !== event.turnId)
          .map((entry) => entry.id)
        this.session.append({
          kind: 'compaction-start',
          turnId: event.turnId,
          compactionId,
        })
        this.session.append({
          kind: 'compaction',
          turnId: event.turnId,
          summary: event.summary,
          compactedMessages: event.compactedMessages,
          tokensBefore: event.tokensBefore,
          tokensAfter: event.tokensAfter,
          shadowedEventIds,
        })
        this.session.append({
          kind: 'compaction-end',
          turnId: event.turnId,
          compactionId,
        })
        this.session.flush()
        break
      }
      case 'tool-started':
        this.flushThinking(event.turnId)
        this.flushText(event.turnId)
        this.session.append({
          kind: 'tool-call',
          turnId: event.turnId,
          call: event.call,
          episode: event.episode,
          ...(event.step === undefined ? {} : { step: event.step }),
        })
        // 工具调用落盘后再执行,刷新时才能识别为 interrupted 并补配对
        this.session.flush()
        break
      case 'tool-finished':
        this.session.append({
          kind: 'tool-result',
          turnId: event.turnId,
          call: event.call,
          result: event.result,
          ...(event.step === undefined ? {} : { step: event.step }),
          ...(event.durationMs === undefined ? {} : { durationMs: event.durationMs }),
        })
        this.session.flush()
        break
      case 'error':
        this.session.append({
          kind: 'error',
          turnId: event.turnId,
          message: event.error.message,
          appliedTransactions: appliedTransactions(this.session.events(), event.turnId),
          retryable: event.error.retryable,
        })
        this.session.flush()
        break
      case 'turn-finished':
        if (event.stopReason === 'max_duration') {
          this.endEarly(event.turnId, '生成超时，已停止', 'failed', 'max_duration')
          break
        }
        this.flushThinking(event.turnId)
        this.flushText(event.turnId)
        this.session.append({
          kind: 'turn',
          turnId: event.turnId,
          status:
            event.stopReason === 'error' || event.stopReason === 'loop_detected'
              ? 'failed'
              : 'finished',
          ...(event.stopReason === undefined ? {} : { stopReason: event.stopReason }),
        })
        this.session.flush()
        break
      case 'turn-failed':
        this.flushThinking(event.turnId)
        this.flushText(event.turnId)
        this.session.append({
          kind: 'error',
          turnId: event.turnId,
          message: event.message,
          appliedTransactions: appliedTransactions(this.session.events(), event.turnId),
          retryable: event.retryable ?? true,
        })
        this.session.append({
          kind: 'turn',
          turnId: event.turnId,
          status: 'failed',
          stopReason: 'error',
        })
        this.session.flush()
        break
      case 'turn-aborted':
        this.endEarly(event.turnId, '本轮已取消', 'aborted', 'aborted')
        break
      case 'steer-applied':
        this.session.append({
          kind: 'user',
          turnId: event.turnId,
          text: `${LIVE_STEER_PREFIX} ${event.text}`,
          isSteer: true,
        })
        this.session.flush()
        break
      case 'steer-queued':
      case 'steer-dropped':
        break
      case 'guard-triggered':
        if (event.reason === 'loop_detected') {
          this.flushThinking(event.turnId)
          this.flushText(event.turnId)
          this.session.append({
            kind: 'error',
            turnId: event.turnId,
            message: event.message,
            retryable: true,
          })
          this.session.flush()
        }
        break
    }
  }
}
