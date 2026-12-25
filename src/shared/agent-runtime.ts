/**
 * Agent Runtime 统一接口(M0 任务 4.1~4.3;m0-foundation agent-runtime 规格增量)。
 *
 * 接口定义必须位于 src/shared/(规格):对话面板与工具执行层只依赖本接口,
 * 禁止依赖任何具体供应商实现;Mock / OpenAI 兼容 / Anthropic 三实现由组装层
 * 注入切换(规格:可替换实现)。本文件只冻结契约形状,实现位于 src/agent/runtime/(M1 起)。
 *
 * 注意:本目录相对导入必须带 `.js` 扩展名 —— src/shared 同时被
 * tsconfig.server.json(nodenext 解析)检查。
 */

import type {
  DryRunResult,
  ToolCall,
  ToolDefinition,
  ToolExecutionContext,
  ToolExecutionResult,
} from './tool-protocol.js'

// ---------------------------------------------------------------------------
// 事件流(任务 4.1:接收文本增量、工具调用、错误;工具结果经 resume 回传)
// ---------------------------------------------------------------------------

/**
 * Runtime 层错误码,与工具层 ToolErrorCode 分离(后者以 tool result 形式回传模型自纠)。
 *
 * `aborted` 目前没有产生路径:接口未提供取消入口(AbortSignal),调用方中断对话只能提前放弃
 * 拉取事件流(M1 可接受)。M2 接入真实 provider 前必须二选一——增加显式取消入口并在用户中断时
 * 发出该错误码,或删除该码(I5,已记入 M2 待办)。
 */
export type AgentErrorCode =
  'provider_error' | 'network_error' | 'protocol_error' | 'context_budget_exceeded' | 'aborted'

/** Runtime 层错误载荷。 */
export interface AgentError {
  readonly code: AgentErrorCode
  /** 面向用户的可读信息(面向模型的自纠提示走 ToolExecutionFailure.message) */
  readonly message: string
  /** 调用方可据此提示用户重试 */
  readonly retryable: boolean
}

/**
 * Runtime 事件流事件。
 *
 * - 流的终止事件是 turn-done;error 事件不终止流(一轮指令可先出错、后兜底),仍以 turn-done 收尾。
 * - 工具执行结果不经事件下发:调用方(面板/组装层)收到 tool-call 事件后自行经
 *   ToolRegistryFacade 执行,再通过 AgentRuntime.resume 回传——工具结果因此同时
 *   为调用方所知(写入执行历史/面板记录),无需重复广播。
 */
export type AgentEvent =
  /**
   * 每轮 converse 的首个事件:告知本轮指令的 episode。
   * 规格:Runtime 必须在指令发起时生成新的 episode ID(UUID v4)并传入工具执行上下文;
   * 实现方式是 Runtime 生成后经本事件告知调用方,由调用方构造 ToolExecutionContext
   * 时填入 ctx.episode(执行层只引用不生成,D14)。
   */
  | { readonly kind: 'episode-started'; readonly episode: string }
  /** 流式文本分片(规格:纯文本回复必须流式输出) */
  | { readonly kind: 'text-delta'; readonly text: string }
  /** 一段流式文本输出结束 */
  | { readonly kind: 'text-done' }
  /**
   * 工具调用参数流式增量(用于流式虚影等乐观 UI 预览;不改变「参数收齐后才进入执行链路」的语义)。
   * - `delta` 为本次新增的 JSON 参数文本分片;
   * - `partialJson` 为截至当前的累计参数 JSON 文本(尚未闭合);
   * - `episode` 冗余携带,与后续配对的 `tool-call` 事件保持一致。
   */
  | {
      readonly kind: 'tool-call-args-delta'
      readonly callId: string
      readonly toolName: string
      readonly delta: string
      readonly partialJson: string
      readonly episode: string
    }
  /**
   * 模型发起工具调用(规格:工具调用回合参数收齐后才进入执行链路)。
   * episode 冗余携带,便于调用方在不保存流状态的前提下构造执行上下文。
   */
  | { readonly kind: 'tool-call'; readonly call: ToolCall; readonly episode: string }
  /** 一轮指令结束(其间可能经历多次 tool-call ↔ resume 循环);事件流的终止事件 */
  | { readonly kind: 'turn-done' }
  /** 错误事件(含可重试标记) */
  | { readonly kind: 'error'; readonly error: AgentError }
  /** 一次 provider 请求的 envelope trace;不包含 key/prompt 全文 */
  | {
      readonly kind: 'request'
      readonly provider: string
      readonly model: string
      readonly toolNames: readonly string[]
      readonly contextHash?: string
      readonly estimatedTokens: number
      readonly contextWindow: number
      readonly outputTokens: number
    }
  /** 旧历史被压缩成 summary;原始 session 仍保留 */
  | {
      readonly kind: 'compaction'
      readonly summary: string
      readonly compactedMessages: number
      readonly tokensBefore: number
      readonly tokensAfter: number
      /** false 表示仅本次请求临时降级，不持久化覆盖长期会话历史 */
      readonly durable?: boolean
    }

// ---------------------------------------------------------------------------
// 对话发起与 Runtime 主接口(任务 4.1)
// ---------------------------------------------------------------------------

/** 允许的图片 MIME 类型(与 provider 的 image content block 对齐)。 */
export type AgentImageMediaType = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'

/** 一张用户输入的图片;data 是 base64(不含 data: 前缀)。 */
export interface AgentImage {
  readonly mediaType: AgentImageMediaType
  readonly data: string
  readonly name?: string
}

/** provider 无关的历史工具调用(用于把 AgentSession 回放给真实模型)。 */
export interface AgentHistoryToolCall {
  readonly callId: string
  readonly toolName: string
  readonly input: Readonly<Record<string, unknown>>
}

/** Anthropic 等供应商的签名思考块（用于跨会话重试恢复）。 */
export type AgentHistoryThinkingBlock =
  | { readonly type: 'thinking'; readonly thinking: string; readonly signature: string }
  | { readonly type: 'redacted_thinking'; readonly data: string }

/** provider 无关的历史消息。 */
export type AgentHistoryMessage =
  | { readonly role: 'user'; readonly content: string; readonly images?: readonly AgentImage[] }
  | {
      readonly role: 'assistant'
      readonly content: string
      readonly toolCalls?: readonly AgentHistoryToolCall[]
      /** DeepSeek 等推理模型关联本步工具调用的思考内容，供重试与重挂载恢复 */
      readonly reasoningContent?: string
      /** Anthropic extended thinking 签名思考块，供重试与重挂载恢复 */
      readonly thinkingBlocks?: readonly AgentHistoryThinkingBlock[]
    }
  | {
      readonly role: 'tool'
      readonly toolCallId: string
      readonly content: string
      readonly isError?: boolean
    }

/** 一条用户指令 = 对话面板发出的一条用户消息(规格)。 */
export interface ConversationInput {
  /** 用户消息文本 */
  readonly message: string
  /** 随本轮消息发送的图片;当前模型支持 image content block。 */
  readonly images?: readonly AgentImage[]
  /** 本轮开始前的会话历史;真实 provider 用于恢复多轮上下文。 */
  readonly history?: readonly AgentHistoryMessage[]
  /** 已渲染的画布上下文;由组装层生成,provider 作为 system 注入。 */
  readonly context?: string
  /** 与 context 对应的 hash,用于 request trace。 */
  readonly contextHash?: string
  /** 是否为重试上一轮指令:避免向模型重复追加用户消息 */
  readonly isRetry?: boolean
}

/** 统一 Runtime 接口:面板与工具执行层只依赖此抽象。 */
export interface AgentRuntime {
  /**
   * 发起一轮对话,返回事件流。
   * 生命周期:生成新 episode(首个事件 episode-started)→ 按实现行为产出
   * 文本/工具调用/错误事件 → turn-done 收尾。
   * 工具执行是调用方职责:收到 tool-call 事件 → 经 ToolRegistryFacade 执行
   * (episode 与 actorId 填入 ctx)→ resume 回传结果 → 流继续。
   * 并发约定(审查 C1 冻结):同一实例允许多条 converse 流并发,各流状态
   * (等待回传的挂起点、回传缓冲、脚本快照)相互隔离,流间经 callId 配对、
   * 互不串扰;实现不得以实例级单值承载单流状态。
   */
  converse(input: ConversationInput): AsyncIterable<AgentEvent>

  /**
   * 工具执行结果回传:callId 必须与「本实例某条活跃流已发出的 tool-call 事件」
   * 配对,且每个 callId 只接受一次回传;不匹配(从未发出、已回传、流已结束)
   * 直接抛错(fast-fail,审查 I1 冻结:调用方配对错误不得被静默吞掉)。
   * 回传可先于流到达等待点(事件流是拉取驱动):实现负责缓冲到配对流消费。
   * 结果 ok:false 同样回传,由实现决定后续行为
   * (真实 provider 交模型自纠,Mock 一律继续回放)。
   */
  resume(callId: string, result: ToolExecutionResult): void

  /** 当前全部可调用工具的 provider 无关描述(D11:翻译为供应商格式是 Runtime 实现的职责)。 */
  tools(): readonly ToolDefinition[]

  /**
   * 工具执行后更新当前 turn 的 system context。
   * 可选:Mock/不支持动态上下文的实现可以忽略;ProviderRuntime 会在下一 step 使用新值。
   */
  updateContext?(context: string | undefined, hash?: string): void

  /** 注入本轮取消信号（按轮次中止上游请求）。 */
  setAbortSignal?(signal: AbortSignal | undefined): void

  /** 按身份清理取消信号，避免旧轮收尾抹除新轮信号。 */
  clearAbortSignal?(signal: AbortSignal | undefined): void
}

// ---------------------------------------------------------------------------
// 实现注册与组装层注入约定(任务 4.2)
// ---------------------------------------------------------------------------

/** 实现标识(规格:Mock / OpenAI 兼容 / Anthropic 三实现可切换)。 */
export type AgentRuntimeProviderId = 'mock' | 'openai-compatible' | 'anthropic'

/** Runtime 工厂:组装层(app)按注入的 provider 创建 Runtime,面板对实现无感知。 */
export interface AgentRuntimeProvider {
  readonly id: AgentRuntimeProviderId
  createRuntime(deps: RuntimeDeps): AgentRuntime
}

/** provider 无关的 Runtime 配置(M1 占位形状,M2 真实 provider 接入时按需收紧)。 */
export interface RuntimeConfig {
  /** 模型标识(真实 provider 使用;Mock 忽略) */
  readonly model?: string
  /** API 端点,真实模式经 server 代理(真实 provider 使用;Mock 忽略) */
  readonly baseURL?: string
  /** provider context window;缺省按模型映射 */
  readonly contextWindow?: number
  /** 输出 token reserve;缺省 2048 */
  readonly outputTokens?: number
  /** 其余供应商特定选项原样透传给对应实现 */
  readonly options?: Readonly<Record<string, unknown>>
}

/** 创建 Runtime 的依赖注入。 */
export interface RuntimeDeps {
  readonly config: RuntimeConfig
  /** C 线暴露给 B 的窄门面(见 ToolRegistryFacade) */
  readonly registry: ToolRegistryFacade
}

/**
 * C 线暴露给 B 线的工具执行窄门面:比 ToolRegistry 窄,
 * 不暴露 register/unregister(注册管理属于 C 线与组装层),
 * Runtime 只发现工具、并驱动「执行/试算」两条路径。
 */
export interface ToolRegistryFacade {
  list(): readonly ToolDefinition[]
  execute(call: ToolCall, ctx: ToolExecutionContext): Promise<ToolExecutionResult>
  dryRun(call: ToolCall, ctx: ToolExecutionContext): Promise<DryRunResult>
}

// ---------------------------------------------------------------------------
// Mock Agent 脚本化驱动约定(任务 4.3)
// ---------------------------------------------------------------------------

/** Mock 脚本步骤:say 输出文本 / call 发起工具调用并等待 resume / fail 注入错误事件。 */
export type MockStep =
  | { readonly kind: 'say'; readonly text: string }
  | { readonly kind: 'call'; readonly call: ToolCall }
  | { readonly kind: 'fail'; readonly error: AgentError }

/**
 * Mock 脚本:按序回放。同一套脚本化场景必须在 Mock 与真实 provider 实现上
 * 行为一致(规格:可替换性验证;CI 中仅以 Mock 执行)。
 */
export type MockScript = readonly MockStep[]

/** Mock Agent 的脚本化扩展:装载待回放脚本(自动化测试、本地开发与无网演示用)。 */
export interface ScriptedRuntime extends AgentRuntime {
  load(script: MockScript): void
}
