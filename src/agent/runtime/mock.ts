/**
 * Mock Agent Runtime(M0 任务 4.3 脚本化约定 · M1 任务 3.2~3.3 实现)。
 *
 * 完全离线:不发起任何网络与模型 API 调用(规格:Mock Agent 离线可用),
 * 按装载的 MockScript 按序回放:
 * - say:text-delta 按 8 字符分片流式输出,随后发 text-done;
 * - call:发出 tool-call 事件后阻塞,等待调用方 resume 回传执行结果才继续
 *   后续步骤(工具执行是调用方职责:面板/测试经 ToolRegistryFacade 执行后回传;
 *   回传结果内容不影响回放——真实 provider 才把结果交给模型自纠,Mock 一律继续,
 *   这正是「失败路径继续」的 Mock 等价物);
 * - fail:原样发出错误事件,不终止回放;
 * 脚本回放完毕发 turn-done;未 load 脚本时等效空脚本(episode-started → turn-done)。
 *
 * episode 在 converse 开始时以 crypto.randomUUID() 生成(规格:指令发起时生成、
 * 同一指令的全部工具执行共享),经首个 episode-started 事件与每个 tool-call 事件
 * 告知调用方,由其填入 ToolExecutionContext(执行层只引用不生成,D14)。
 */

import type {
  AgentError,
  AgentEvent,
  AgentRuntimeProvider,
  ConversationInput,
  MockScript,
  RuntimeDeps,
  ScriptedRuntime,
} from '../../shared/agent-runtime'
import type { ToolCall, ToolDefinition, ToolExecutionResult } from '../../shared/tool-protocol'

/** 动态规划器每轮可产出的非工具步骤（文本输出或错误事件） */
export type MockDynamicStep =
  | { readonly kind: 'say'; readonly text: string }
  | { readonly kind: 'fail'; readonly error: AgentError }

/** 传递给动态规划器的单轮上下文：输入、全局 episode 与阻塞等待真实回传的 callTool */
export interface MockTurnPlanContext {
  readonly input: ConversationInput
  readonly episode: string
  readonly callTool: (call: ToolCall) => Promise<ToolExecutionResult>
}

export type MockTurnPlanner = (
  ctx: MockTurnPlanContext,
) => AsyncGenerator<MockDynamicStep, void, void>

/** Mock 工具参数分段流式吐出配置（用于本地验证与自动化测试观测流式生长虚影） */
export interface MockToolArgsStreamOptions {
  /**
   * 将工具调用参数切分为多段 JSON 文本；缺省使用 `splitCreateElementsIntoChunks`
   * （对 create_elements 的 elements 数组按元素边界逐段切分）。
   */
  readonly splitCallArgs?: (call: ToolCall) => readonly string[]
  /** 每发出一个参数分片后的可选异步延迟（毫秒，默认 0） */
  readonly delayMs?: number
  /** 每发出一个参数分片后的可选钩子（可用于测试逐帧同步断言） */
  readonly onChunkEmitted?: (info: {
    readonly call: ToolCall
    readonly chunkIndex: number
    readonly totalChunks: number
    readonly delta: string
    readonly partialJson: string
  }) => void | Promise<void>
}

export interface MockRuntimeProviderOptions {
  readonly planTurn?: MockTurnPlanner
  /** 启用后在发出完整 tool-call 之前分段发出 tool-call-args-delta */
  readonly streamToolArgs?: MockToolArgsStreamOptions
}

/**
 * 将 `create_elements` 的参数按 `elements` 数组逐个元素切分成等长段数，
 * 同时原样保留 `call.input` 上的全部其他属性与键序，确保所有分片拼接后
 * 与 `JSON.stringify(call.input)` 逐字节一致。
 * 其他工具返回单段完整 JSON（仅在调用方启用 streamToolArgs 时使用）。
 */
export function splitCreateElementsIntoChunks(call: ToolCall): readonly string[] {
  const serialized = JSON.stringify(call.input)
  if (serialized === undefined || serialized === '') return []

  if (call.toolName === 'create_elements') {
    const rawElements = call.input.elements
    if (Array.isArray(rawElements) && rawElements.length > 0) {
      const entries = Object.entries(call.input).filter(([, value]) => value !== undefined)
      const elementsIndex = entries.findIndex(([key]) => key === 'elements')
      if (elementsIndex >= 0) {
        const beforeParts = entries
          .slice(0, elementsIndex)
          .map(([key, value]) => `${JSON.stringify(key)}:${JSON.stringify(value)}`)
        const afterParts = entries
          .slice(elementsIndex + 1)
          .map(([key, value]) => `${JSON.stringify(key)}:${JSON.stringify(value)}`)
        const prefixBeforeArray = `{${beforeParts.length > 0 ? `${beforeParts.join(',')},` : ''}"elements":[`
        const suffixAfterArray = `]${afterParts.length > 0 ? `,${afterParts.join(',')}` : ''}}`
        const total = rawElements.length
        return rawElements.map((item, index) => {
          const itemJson = JSON.stringify(item)
          const prefix = index === 0 ? prefixBeforeArray : ','
          const suffix = index === total - 1 ? suffixAfterArray : ''
          return `${prefix}${itemJson}${suffix}`
        })
      }
    }
  }
  return [serialized]
}

/** say 步骤的 text-delta 分片粒度(字符数,按 code point 计数):只影响流式观感,不影响拼接结果 */
const TEXT_DELTA_CHUNK_SIZE = 8

/**
 * 生成 UUID v4 形状的 episode ID(I4)。
 * `crypto.randomUUID` 只在安全上下文(HTTPS / localhost)提供,面板经局域网 HTTP
 * 访问时会直接抛 TypeError,故降级到 getRandomValues,再降级到 Math.random 拼装。
 */
function createEpisodeId(): string {
  const cryptoApi = globalThis.crypto as Crypto | undefined
  if (typeof cryptoApi?.randomUUID === 'function') return cryptoApi.randomUUID()
  const bytes = new Uint8Array(16)
  if (typeof cryptoApi?.getRandomValues === 'function') {
    cryptoApi.getRandomValues(bytes)
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256)
  }
  // RFC 4122 v4:第 7 字节高 4 位固定 0100,第 9 字节高 2 位固定 10
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** 等待回传的挂起点:resume 按 callId 配对后放行 */
interface PendingResume {
  readonly callId: string
  readonly resolve: (result: ToolExecutionResult) => void
}

/**
 * 一条活跃 converse 流的会话状态(并发隔离单元,审查 C1 整改):
 * 流间互不共享等待点与缓冲,并发/重叠 converse 不再互相覆写挂起状态;
 * resume 只对活跃流已发出的 callId 生效,不匹配直接抛错(fast-fail,接口注释冻结)。
 */
interface ConversationSession {
  /** 装载脚本快照:回放中再次 load 不影响本流(实现「拷贝快照」承诺) */
  readonly script: MockScript
  /** 等待回传的挂起点(同一流同一时刻至多一个) */
  pending: PendingResume | null
  /** 回传先于等待点到达时的缓冲(仅本流可见,流结束即丢弃 → 不跨轮残留) */
  readonly resumeBuffer: Map<string, ToolExecutionResult>
  /** 本流已发出、尚未回传的 callId(每个 callId 只接受一次回传) */
  readonly awaitingCallIds: Set<string>
}

export class MockAgentRuntime implements ScriptedRuntime {
  private readonly deps: RuntimeDeps
  private readonly planTurn?: MockTurnPlanner
  private readonly streamToolArgs?: MockToolArgsStreamOptions
  private script: MockScript = []
  private hasExplicitScript = false
  /** 活跃会话集合:resume 在其中按 callId 配对,流结束(含提前中断)即注销 */
  private readonly sessions = new Set<ConversationSession>()

  constructor(deps: RuntimeDeps, options: MockRuntimeProviderOptions = {}) {
    this.deps = deps
    this.planTurn = options.planTurn
    this.streamToolArgs = options.streamToolArgs
  }

  /** 装载脚本(拷贝快照:再次 load 不影响已开始的回放)。 */
  load(script: MockScript): void {
    this.script = [...script]
    this.hasExplicitScript = true
  }

  tools(): readonly ToolDefinition[] {
    return this.deps.registry.list()
  }

  /**
   * 离线演示模式下的可选思考摘要：仅当思考强度开启时向 Harness 产出思考轨迹，
   * 不影响 ScriptedRuntime.converse 的标准 AgentEvent 输出。
   */
  getThinkingPrelude(input: string): string | undefined {
    const effort = this.deps.config.options?.thinkingEffort
    if (effort !== 'low' && effort !== 'medium' && effort !== 'high') {
      return undefined
    }
    const label = effort === 'low' ? '轻量' : effort === 'medium' ? '标准' : '深度'
    const summary = input.trim() === '' ? '默认演示指令' : input.trim().slice(0, 48)
    return `【思考档位：${label}】分析指令「${summary}」→ 规划节点坐标与连接顺序，再经 ToolRegistry 原子写入画布。`
  }

  resume(callId: string, result: ToolExecutionResult): void {
    // 挂起中的流优先:callId 与等待点配对,直接放行
    for (const session of this.sessions) {
      if (session.pending !== null && session.pending.callId === callId) {
        session.pending.resolve(result)
        session.pending = null
        session.awaitingCallIds.delete(callId)
        return
      }
    }
    // 回传先于等待点(拉取驱动):只缓冲进「已发出该 callId 的活跃流」,跨流不串扰
    for (const session of this.sessions) {
      if (session.awaitingCallIds.has(callId)) {
        session.resumeBuffer.set(callId, result)
        session.awaitingCallIds.delete(callId)
        return
      }
    }
    // 从未发出过的 callId(拼写错误 / 重复回传 / 流已结束):fast-fail,不静默缓冲
    throw new Error(
      `resume 的 callId「${callId}」不匹配任何活跃对话流的 tool-call 事件(未发出、已回传或流已结束)`,
    )
  }

  async *converse(input: ConversationInput): AsyncIterable<AgentEvent> {
    const session: ConversationSession = {
      script: this.script,
      pending: null,
      resumeBuffer: new Map(),
      awaitingCallIds: new Set(),
    }
    this.sessions.add(session)
    try {
      const episode = createEpisodeId()
      yield { kind: 'episode-started', episode }

      if (!this.hasExplicitScript && this.planTurn !== undefined) {
        yield* this.converseDynamic(session, episode, input, this.planTurn)
      } else {
        yield* this.converseStatic(session, episode)
      }
      yield { kind: 'turn-done' }
    } finally {
      // 流结束(正常/异常/调用方提前中断)即注销:此后迟到的 resume 走 fast-fail,不再滞留
      this.sessions.delete(session)
    }
  }

  private async *streamSay(text: string): AsyncIterable<AgentEvent> {
    // 按 code point 分片:不能按 UTF-16 code unit 切,否则 emoji 等增补平面字符
    // 的 surrogate pair 会被拆进相邻两个分片(I3)
    const codePoints = Array.from(text)
    for (let start = 0; start < codePoints.length; start += TEXT_DELTA_CHUNK_SIZE) {
      yield {
        kind: 'text-delta',
        text: codePoints.slice(start, start + TEXT_DELTA_CHUNK_SIZE).join(''),
      }
    }
    yield { kind: 'text-done' }
  }

  private async *streamToolArgsDeltas(call: ToolCall, episode: string): AsyncIterable<AgentEvent> {
    if (this.streamToolArgs === undefined) return
    const splitter = this.streamToolArgs.splitCallArgs ?? splitCreateElementsIntoChunks
    const chunks = splitter(call)
    if (chunks.length === 0) return
    let partialJson = ''
    for (let index = 0; index < chunks.length; index += 1) {
      const delta = chunks[index]!
      if (delta === '') continue
      partialJson += delta
      yield {
        kind: 'tool-call-args-delta',
        callId: call.callId,
        toolName: call.toolName,
        delta,
        partialJson,
        episode,
      }
      if (this.streamToolArgs.onChunkEmitted !== undefined) {
        await this.streamToolArgs.onChunkEmitted({
          call,
          chunkIndex: index,
          totalChunks: chunks.length,
          delta,
          partialJson,
        })
      }
      const delayMs = this.streamToolArgs.delayMs ?? 0
      if (delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs))
      }
    }
  }

  private async *converseStatic(
    session: ConversationSession,
    episode: string,
  ): AsyncIterable<AgentEvent> {
    for (const step of session.script) {
      if (step.kind === 'say') {
        yield* this.streamSay(step.text)
      } else if (step.kind === 'call') {
        yield* this.streamToolArgsDeltas(step.call, episode)
        // callId 在事件产出前登记:调用方收到 tool-call 即可 resume(拉取驱动时序)
        session.awaitingCallIds.add(step.call.callId)
        yield { kind: 'tool-call', call: step.call, episode }
        await this.waitForResume(session, step.call.callId)
      } else {
        yield { kind: 'error', error: step.error }
      }
    }
  }

  private async *converseDynamic(
    session: ConversationSession,
    episode: string,
    input: ConversationInput,
    planTurn: MockTurnPlanner,
  ): AsyncIterable<AgentEvent> {
    interface PendingToolRequest {
      readonly call: ToolCall
      readonly resolve: (result: ToolExecutionResult) => void
      readonly reject: (reason: Error) => void
    }
    let nextToolRequest: ((req: PendingToolRequest) => void) | null = null
    const queuedToolRequests: PendingToolRequest[] = []
    let closed = false

    const nextToolSignal = (): Promise<PendingToolRequest> => {
      const queued = queuedToolRequests.shift()
      if (queued !== undefined) return Promise.resolve(queued)
      return new Promise<PendingToolRequest>((resolve) => {
        nextToolRequest = resolve
      })
    }

    const callTool = (call: ToolCall): Promise<ToolExecutionResult> => {
      if (closed) {
        return Promise.reject(new Error('对话流已结束'))
      }
      // 必须在发出 tool-call 事件前登记 awaitingCallIds（拉取驱动兼容）
      session.awaitingCallIds.add(call.callId)
      return new Promise<ToolExecutionResult>((resolve, reject) => {
        const req: PendingToolRequest = { call, resolve, reject }
        if (nextToolRequest !== null) {
          const notify = nextToolRequest
          nextToolRequest = null
          notify(req)
        } else {
          queuedToolRequests.push(req)
        }
      })
    }

    const iterator = planTurn({ input, episode, callTool })
    let pendingStep: Promise<IteratorResult<MockDynamicStep, void>> | null = null
    let pendingToolPromise: Promise<PendingToolRequest> = nextToolSignal()
    let activeToolReject: ((reason: Error) => void) | null = null

    try {
      while (true) {
        if (pendingStep === null) {
          pendingStep = iterator.next()
        }
        const winner = await Promise.race([
          pendingStep.then((result) => ({ kind: 'step' as const, result })),
          pendingToolPromise.then((req) => ({ kind: 'tool' as const, req })),
        ])

        if (winner.kind === 'tool') {
          const { req } = winner
          // 先挂载下一次工具请求监听再放行当前工具结果，防止连续两次 callTool 时遗漏信号
          pendingToolPromise = nextToolSignal()
          activeToolReject = req.reject
          yield* this.streamToolArgsDeltas(req.call, episode)
          yield { kind: 'tool-call', call: req.call, episode }
          const result = await this.waitForResume(session, req.call.callId)
          activeToolReject = null
          req.resolve(result)
          continue
        }

        pendingStep = null
        if (winner.result.done) {
          break
        }
        const step = winner.result.value
        if (step.kind === 'say') {
          yield* this.streamSay(step.text)
        } else {
          yield { kind: 'error', error: step.error }
        }
      }
    } finally {
      closed = true
      if (activeToolReject !== null) {
        activeToolReject(new Error('对话流已提前终止'))
        activeToolReject = null
      }
      while (queuedToolRequests.length > 0) {
        queuedToolRequests.shift()?.reject(new Error('对话流已提前终止'))
      }
      void iterator.return?.(undefined).catch(() => undefined)
    }
  }

  /** 等待调用方 resume:先查本流缓冲(回传先于等待点到达),否则挂起直到配对的 resume。 */
  private async waitForResume(
    session: ConversationSession,
    callId: string,
  ): Promise<ToolExecutionResult> {
    const buffered = session.resumeBuffer.get(callId)
    if (buffered !== undefined) {
      session.resumeBuffer.delete(callId)
      return buffered
    }
    return new Promise<ToolExecutionResult>((resolve) => {
      session.pending = { callId, resolve }
    })
  }
}

/** Mock provider:id 'mock',组装层注入后面板对实现无感知(规格:可替换实现)。 */
export function createMockRuntimeProvider(
  options: MockRuntimeProviderOptions = {},
): AgentRuntimeProvider {
  return {
    id: 'mock',
    createRuntime: (deps) => new MockAgentRuntime(deps, options),
  }
}
