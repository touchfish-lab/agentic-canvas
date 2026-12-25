/** 把 Harness 事件记录成 per-canvas AgentSession 事件;UI 不再单独存 thread。 */

import type { AttributedTransaction } from '../../shared/transaction'
import type { HarnessEvent, HarnessPlugin } from '../harness/types'
import type { CanvasWriteMode } from '../runtime/providers/types'
import { LIVE_STEER_PREFIX } from '../runtime/providers/runtime'
import { appliedTransactions, stopMessage } from './interruption'
import { visibleReply } from './visibleReply'
import type { AgentSession } from './session'
import type { AgentSessionEvent } from './types'

export interface DetachSessionOptions {
  /** 画布 store 中已提交的事务列表，用于在切换画布中断时补录已提交但尚未记录的事务 */
  readonly storeTransactions?: readonly AttributedTransaction[]
}

interface CompactionUnit {
  readonly eventIds: string[]
  readonly messageCount: number
  /** 本单元在完整事件日志中的实际时间终点下标（compaction 单元按其遮蔽的原始事件计算） */
  readonly chronologicalEndIndex: number
}

/**
 * 精确计算本次 compaction 实际压缩的 surface 事件 ID：
 * - 仅遮蔽前 compactedMessages 条历史消息对应的最旧事件；
 * - 绝不遮蔽当前 turnId、当前指令的原始非 steer user 及其重试尝试；
 * - 绝不在 tool-call 与其配对的 tool-result 之间切断；
 * - 若被遮蔽的是旧 compaction，展开其 shadowedEventIds 防止旧消息复活，并按原始事件位置计算时间终点。
 */
function computeShadowedEventIds(
  session: AgentSession,
  currentTurnId: string,
  compactedMessages: number,
): string[] {
  if (compactedMessages <= 0) return []
  const surface = session.surfaceEvents()
  if (surface.length === 0) return []

  const allEvents = session.events()
  const allIndexById = new Map<string, number>()
  const eventById = new Map<string, AgentSessionEvent>()
  for (let i = 0; i < allEvents.length; i += 1) {
    const entry = allEvents[i]!
    allIndexById.set(entry.id, i)
    eventById.set(entry.id, entry)
  }

  let lastInstructionIdx = -1
  for (let index = surface.length - 1; index >= 0; index -= 1) {
    const entry = surface[index]!
    if (entry.kind === 'user' && entry.isSteer !== true) {
      lastInstructionIdx = index
      break
    }
  }
  const currentTurnIdx = surface.findIndex((entry) => entry.turnId === currentTurnId)

  let stopIndex = surface.length
  if (lastInstructionIdx >= 0) stopIndex = Math.min(stopIndex, lastInstructionIdx)
  if (currentTurnIdx >= 0) stopIndex = Math.min(stopIndex, currentTurnIdx)
  if (stopIndex <= 0) return []

  const eligible = surface.slice(0, stopIndex)
  const units: CompactionUnit[] = []
  let index = 0
  while (index < eligible.length) {
    const entry = eligible[index]!
    if (entry.kind === 'compaction') {
      if (entry.summary !== '') {
        let chronologicalEndIndex = -1
        for (const shadowedId of entry.shadowedEventIds) {
          const shadowedEvent = eventById.get(shadowedId)
          if (shadowedEvent === undefined || shadowedEvent.kind === 'compaction') continue
          const pos = allIndexById.get(shadowedId) ?? -1
          if (pos > chronologicalEndIndex) chronologicalEndIndex = pos
        }
        units.push({
          eventIds: [entry.id, ...entry.shadowedEventIds],
          messageCount: 1,
          chronologicalEndIndex,
        })
      }
      index += 1
      continue
    }
    if (entry.kind === 'user' || entry.kind === 'canvas') {
      units.push({
        eventIds: [entry.id],
        messageCount: 1,
        chronologicalEndIndex: allIndexById.get(entry.id) ?? -1,
      })
      index += 1
      continue
    }
    if (entry.kind === 'thinking' || entry.kind === 'assistant' || entry.kind === 'tool-call') {
      const eventIds: string[] = []
      const callIds = new Set<string>()
      let hasAssistantOrTool = false
      let chronologicalEndIndex = -1
      while (
        index < eligible.length &&
        (eligible[index]!.kind === 'thinking' ||
          eligible[index]!.kind === 'assistant' ||
          eligible[index]!.kind === 'tool-call')
      ) {
        const current = eligible[index]!
        eventIds.push(current.id)
        const pos = allIndexById.get(current.id) ?? -1
        if (pos > chronologicalEndIndex) chronologicalEndIndex = pos
        if (current.kind === 'assistant') hasAssistantOrTool = true
        if (current.kind === 'tool-call') {
          hasAssistantOrTool = true
          callIds.add(current.call.callId)
        }
        index += 1
      }
      if (!hasAssistantOrTool) {
        // 仅有孤立 thinking 事件时并入前一个单元或等待后续吞并，不单独占消息配额
        if (units.length > 0) {
          units[units.length - 1]!.eventIds.push(...eventIds)
        }
        continue
      }
      if (callIds.size === 0) {
        units.push({ eventIds, messageCount: 1, chronologicalEndIndex })
        continue
      }
      // 把紧随其后的配对 tool-result 与同一 assistant 合并为原子单元，避免切在工具对中间
      let resultCount = 0
      while (index < eligible.length && eligible[index]!.kind === 'tool-result') {
        const current = eligible[index]!
        eventIds.push(current.id)
        const pos = allIndexById.get(current.id) ?? -1
        if (pos > chronologicalEndIndex) chronologicalEndIndex = pos
        resultCount += 1
        index += 1
      }
      const pairedResults = Math.max(callIds.size, resultCount)
      units.push({
        eventIds,
        messageCount: 1 + pairedResults,
        chronologicalEndIndex,
      })
      continue
    }
    // 孤立 tool-result 归入前一个单位或跳过
    if (entry.kind === 'tool-result') {
      if (units.length > 0) {
        const previous = units[units.length - 1]!
        previous.eventIds.push(entry.id)
      }
      index += 1
      continue
    }
    index += 1
  }

  const shadowed = new Set<string>()
  let counted = 0
  let maxChronologicalIndex = -1
  for (const unit of units) {
    if (counted >= compactedMessages) break
    if (counted + unit.messageCount > compactedMessages && counted > 0) break
    for (const id of unit.eventIds) shadowed.add(id)
    counted += unit.messageCount
    if (unit.chronologicalEndIndex > maxChronologicalIndex) {
      maxChronologicalIndex = unit.chronologicalEndIndex
    }
  }

  if (shadowed.size === 0) return []

  // 将被遮蔽时间区间内的 thinking 事件一并遮蔽，避免残余 thinking 污染后续未压缩步骤
  const stopSurfaceId = surface[stopIndex]?.id
  const stopAllIndex =
    stopSurfaceId === undefined
      ? allEvents.length
      : (allIndexById.get(stopSurfaceId) ?? allEvents.length)
  const bound = Math.min(maxChronologicalIndex, stopAllIndex - 1)
  for (let i = 0; i <= bound; i += 1) {
    const entry = allEvents[i]!
    if (entry.kind === 'thinking' && entry.turnId !== currentTurnId) {
      shadowed.add(entry.id)
    }
  }

  return [...shadowed]
}

function extractTransactionAffectedIds(tx: AttributedTransaction): string[] {
  const ids = new Set<string>()
  for (const op of tx.operations) {
    if (op.kind === 'create') {
      const id = op.element.id
      if (typeof id === 'string' && id !== '') ids.add(id)
    } else if (op.kind === 'update' || op.kind === 'delete') {
      if (op.elementId !== '') ids.add(op.elementId)
    }
  }
  return [...ids]
}

function inferToolNameFromTransaction(tx: AttributedTransaction): string {
  if (tx.operations.some((op) => op.kind === 'create')) return 'create_elements'
  if (tx.operations.some((op) => op.kind === 'delete')) return 'delete_elements'
  return 'update_elements'
}

export class SessionRecorder implements HarnessPlugin {
  readonly name = 'session-recorder'
  private readonly session: AgentSession
  private readonly textByTurn = new Map<string, string>()
  private readonly thinkingByTurn = new Map<string, string>()
  private readonly thinkingStartedAtByTurn = new Map<string, number>()

  constructor(
    session: AgentSession,
    private readonly selection?: () => readonly string[],
    private readonly getWriteMode?: () => CanvasWriteMode | undefined,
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

  /** 补录已提交到画布 store 但尚未写入会话日志的本轮事务，保证切换画布中断后账目一致。 */
  private reconcileStoreTransactions(
    turnId: string,
    storeTransactions?: readonly AttributedTransaction[],
  ): void {
    if (storeTransactions === undefined || storeTransactions.length === 0) return
    const events = this.session.events()
    const turnEpisodes = new Set<string>()
    const recordedTxIds = new Set<string>()
    const finishedCallIds = new Set<string>()
    const pendingCalls: Extract<AgentSessionEvent, { readonly kind: 'tool-call' }>[] = []

    for (const event of events) {
      if (event.turnId !== turnId) continue
      if (event.kind === 'episode') turnEpisodes.add(event.episode)
      if (event.kind === 'tool-call') {
        turnEpisodes.add(event.episode)
        pendingCalls.push(event)
      }
      if (event.kind === 'tool-result') {
        finishedCallIds.add(event.call.callId)
        if (event.result.ok && event.result.transaction?.id) {
          recordedTxIds.add(event.result.transaction.id)
        }
      }
    }
    if (turnEpisodes.size === 0) return

    const unresolvedCalls = pendingCalls.filter((entry) => !finishedCallIds.has(entry.call.callId))
    for (const tx of storeTransactions) {
      if (
        tx.origin !== 'agent' ||
        tx.operations.length === 0 ||
        tx.reverts !== undefined ||
        !turnEpisodes.has(tx.episode) ||
        recordedTxIds.has(tx.id)
      ) {
        continue
      }
      const affectedIds = extractTransactionAffectedIds(tx)
      const matchedIdx = unresolvedCalls.findIndex((entry) => entry.episode === tx.episode)
      if (matchedIdx >= 0) {
        const matched = unresolvedCalls.splice(matchedIdx, 1)[0]!
        this.session.append({
          kind: 'tool-result',
          turnId,
          call: matched.call,
          result: {
            ok: true,
            toolName: matched.call.toolName,
            callId: matched.call.callId,
            affectedIds,
            transaction: tx,
            summary: '切换画布前已提交到画布',
          },
          ...(matched.step === undefined ? {} : { step: matched.step }),
        })
      } else {
        const inferredCall = {
          callId: `reconciled-${tx.id}`,
          toolName: inferToolNameFromTransaction(tx),
          input: {},
        }
        this.session.append({
          kind: 'tool-call',
          turnId,
          episode: tx.episode,
          call: inferredCall,
        })
        this.session.append({
          kind: 'tool-result',
          turnId,
          call: inferredCall,
          result: {
            ok: true,
            toolName: inferredCall.toolName,
            callId: inferredCall.callId,
            affectedIds,
            transaction: tx,
            summary: '切换画布前已提交到画布',
          },
        })
      }
      recordedTxIds.add(tx.id)
    }
  }

  // 切走画布时不能等待上游响应，也不能让迟到的取消/成功事件覆盖已写入的终态。
  detach(reason = '切换画布，生成已中断', options?: DetachSessionOptions): void {
    const turnId = this.active
    if (!turnId) return
    this.reconcileStoreTransactions(turnId, options?.storeTransactions)
    this.detached = true
    this.active = undefined
    this.textByTurn.delete(turnId)
    this.thinkingByTurn.delete(turnId)
    this.thinkingStartedAtByTurn.delete(turnId)
    this.endEarly(turnId, reason, 'interrupted')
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
          const writeMode = event.writeMode ?? this.getWriteMode?.()
          this.session.append({
            kind: 'user',
            turnId: event.turnId,
            text: event.input,
            ...(event.mentionedIds === undefined ? {} : { mentionedIds: event.mentionedIds }),
            ...(event.images === undefined ? {} : { images: event.images }),
            ...(writeMode === undefined ? {} : { writeMode }),
          })
        }
        // 与用户消息一起保存。重试没有新消息，也要在首个上下文或工具事件前保存选区。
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
      case 'thinking-meta':
        this.flushThinking(event.turnId)
        this.session.annotateLatestThinking(event.turnId, {
          toolCallIds: event.toolCallIds,
          ...(event.reasoningContent === undefined
            ? {}
            : { reasoningContent: event.reasoningContent }),
          ...(event.signature === undefined ? {} : { signature: event.signature }),
          ...(event.thinkingBlocks === undefined ? {} : { thinkingBlocks: event.thinkingBlocks }),
        })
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
        // 临时溢出降级或空摘要不持久化为长期 checkpoint，防止永久遮蔽历史或当前指令
        if (event.durable === false || event.summary.trim() === '') break
        const shadowedEventIds = computeShadowedEventIds(
          this.session,
          event.turnId,
          event.compactedMessages,
        )
        // 无任何可遮蔽事件时跳过持久化，防止覆盖先前 compaction 导致已压缩旧事件复活
        if (shadowedEventIds.length === 0) break
        const compactionId =
          typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `compaction-${Date.now()}`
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
        // 工具调用保存后再执行,刷新时才能识别为 interrupted 并补配对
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
            event.stopReason === 'error' ||
            event.stopReason === 'loop_detected' ||
            event.stopReason === 'max_steps'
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
        if (event.reason === 'loop_detected' || event.reason === 'max_steps') {
          this.flushThinking(event.turnId)
          this.flushText(event.turnId)
          this.session.append({
            kind: 'error',
            turnId: event.turnId,
            message: event.message,
            appliedTransactions: appliedTransactions(this.session.events(), event.turnId),
            retryable: true,
          })
          this.session.flush()
        }
        break
    }
  }
}
