/**
 * AgentHarness(M2 任务 1.1~1.4 的第一版实现)。
 *
 * 职责边界:
 * - 拥有一次 turn 的完整 Runtime 消费与 tool-call/resume 循环;
 * - UI 只消费 HarnessEvent,不直接 for-await Runtime;
 * - 记忆通过 LoopMemory 追加,不在 harness 内保存 UI 状态;
 * - 取消/失败与正常结束分开表达。
 */

import type { AgentError } from '../../shared/agent-runtime'
import type { ToolCall, ToolExecutionResult } from '../../shared/tool-protocol'
import { InMemoryLoopMemory } from '../memory/in-memory'
import type { LoopMemory } from '../memory/types'
import type { AgentHarnessDeps, HarnessEvent, HarnessPlugin, HarnessState } from './types'

let turnSeq = 0

function createTurnId(): string {
  turnSeq += 1
  return `turn-${Date.now()}-${turnSeq}`
}

function normalizeToolFailure(call: ToolCall, error: unknown): ToolExecutionResult {
  return {
    ok: false,
    toolName: call.toolName,
    callId: call.callId,
    code: 'execution_failed',
    message: `工具桥接执行异常:${error instanceof Error ? error.message : String(error)}`,
  }
}

export class AgentHarness {
  private readonly runtime: AgentHarnessDeps['runtime']
  private readonly executeTool: AgentHarnessDeps['executeTool']
  private readonly memory: LoopMemory
  private readonly plugins: readonly HarnessPlugin[]
  private activeTurn: { id: string; controller: AbortController } | null = null
  private lastInput: string | null = null

  constructor(deps: AgentHarnessDeps) {
    this.runtime = deps.runtime
    this.executeTool = deps.executeTool
    this.memory = deps.memory ?? new InMemoryLoopMemory()
    this.plugins = deps.plugins ?? []
  }

  private emit(event: HarnessEvent): HarnessEvent {
    for (const plugin of this.plugins) {
      try {
        plugin.onEvent?.(event)
      } catch {
        // 插件是旁路能力(telemetry/memory/context),失败不能打断主 turn
      }
    }
    return event
  }

  state(): HarnessState {
    return {
      turnId: this.activeTurn?.id ?? null,
      busy: this.activeTurn !== null,
    }
  }

  /** 取消当前 turn;未完成的工具调用不会再 resume。 */
  stop(): void {
    this.activeTurn?.controller.abort()
  }

  /** 当前是否具备重试条件(不忙且存在上一轮输入)。 */
  canRetry(): boolean {
    return this.activeTurn === null && this.lastInput !== null
  }

  /** 重试上一轮用户输入;只在当前空闲时可用。 */
  retry(): AsyncIterable<HarnessEvent> | null {
    if (this.activeTurn !== null || this.lastInput === null) return null
    return this.send(this.lastInput)
  }

  async *send(raw: string): AsyncIterable<HarnessEvent> {
    const input = raw.trim()
    if (input === '') return
    if (this.activeTurn !== null) {
      throw new Error('上一轮 Agent 仍在执行,不能并发发起新 turn')
    }

    const turnId = createTurnId()
    const controller = new AbortController()
    this.activeTurn = { id: turnId, controller }
    this.lastInput = input
    this.memory.append({ kind: 'user', turnId, text: input, at: Date.now() })

    yield this.emit({ kind: 'turn-started', turnId, input })

    let streamText = ''
    const appendAssistant = (text: string): void => {
      if (text === '') return
      this.memory.append({ kind: 'assistant', turnId, text, at: Date.now() })
    }

    try {
      for await (const event of this.runtime.converse({ message: input })) {
        if (controller.signal.aborted) {
          yield this.emit({ kind: 'turn-aborted', turnId })
          return
        }

        switch (event.kind) {
          case 'episode-started':
            this.memory.append({
              kind: 'episode',
              turnId,
              episode: event.episode,
              at: Date.now(),
            })
            yield this.emit({ kind: 'episode-started', turnId, episode: event.episode })
            break

          case 'text-delta':
            streamText += event.text
            yield this.emit({ kind: 'text-delta', turnId, text: event.text })
            break

          case 'text-done':
            appendAssistant(streamText)
            streamText = ''
            yield this.emit({ kind: 'text-done', turnId })
            break

          case 'tool-call': {
            this.memory.append({ kind: 'tool-call', turnId, call: event.call, at: Date.now() })
            yield this.emit({
              kind: 'tool-started',
              turnId,
              call: event.call,
              episode: event.episode,
            })

            let result: ToolExecutionResult
            try {
              result = await this.executeTool(event.call, event.episode)
            } catch (error) {
              result = normalizeToolFailure(event.call, error)
            }

            this.memory.append({
              kind: 'tool-result',
              turnId,
              callId: event.call.callId,
              result,
              at: Date.now(),
            })
            yield this.emit({ kind: 'tool-finished', turnId, call: event.call, result })

            if (controller.signal.aborted) {
              yield this.emit({ kind: 'turn-aborted', turnId })
              return
            }

            this.runtime.resume(event.call.callId, result)
            break
          }

          case 'error':
            yield this.emit({ kind: 'error', turnId, error: event.error })
            break

          case 'turn-done':
            yield this.emit({ kind: 'turn-finished', turnId })
            return
        }
      }

      // Runtime 流没有显式 turn-done 时的兜底
      yield this.emit(
        controller.signal.aborted
          ? { kind: 'turn-aborted', turnId }
          : { kind: 'turn-finished', turnId },
      )
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      yield this.emit({ kind: 'turn-failed', turnId, message })
    } finally {
      appendAssistant(streamText)
      this.activeTurn = null
    }
  }
}

/** 把 Runtime 错误统一成 harness 可消费的 message(测试与 UI 共用)。 */
export function describeHarnessError(error: AgentError): string {
  return error.message
}
