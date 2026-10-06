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
  AgentEvent,
  AgentRuntimeProvider,
  ConversationInput,
  MockScript,
  RuntimeDeps,
  ScriptedRuntime,
} from '../../shared/agent-runtime'
import type { ToolDefinition, ToolExecutionResult } from '../../shared/tool-protocol'

/** say 步骤的 text-delta 分片粒度(字符数):只影响流式观感,不影响拼接结果 */
const TEXT_DELTA_CHUNK_SIZE = 8

/** 等待回传的挂起点:resume 按 callId 配对后放行 */
interface PendingResume {
  readonly callId: string
  readonly resolve: (result: ToolExecutionResult) => void
}

class MockRuntimeImpl implements ScriptedRuntime {
  private readonly deps: RuntimeDeps
  private script: MockScript = []
  private pending: PendingResume | null = null
  /**
   * resume 的缓冲:AsyncGenerator 是拉取驱动,调用方通常在收到 tool-call 事件、
   * 执行工具并 resume 之后才拉取下一事件,即回传可能先于等待点出现——
   * 先缓冲,等待点到达时按 callId 消费。
   */
  private readonly resumeBuffer = new Map<string, ToolExecutionResult>()

  constructor(deps: RuntimeDeps) {
    this.deps = deps
  }

  /** 装载脚本(拷贝快照:再次 load 不影响已开始的回放)。 */
  load(script: MockScript): void {
    this.script = [...script]
  }

  tools(): readonly ToolDefinition[] {
    return this.deps.registry.list()
  }

  resume(callId: string, result: ToolExecutionResult): void {
    if (this.pending !== null && this.pending.callId === callId) {
      this.pending.resolve(result)
      this.pending = null
      return
    }
    // 无等待点(尚未拉取到等待处)或 callId 不匹配:缓冲待消费
    this.resumeBuffer.set(callId, result)
  }

  async *converse(input: ConversationInput): AsyncIterable<AgentEvent> {
    void input // Mock 不消费消息内容:回复完全由脚本决定,签名保留以对齐真实 Runtime
    const episode = crypto.randomUUID()
    yield { kind: 'episode-started', episode }

    for (const step of this.script) {
      if (step.kind === 'say') {
        for (let start = 0; start < step.text.length; start += TEXT_DELTA_CHUNK_SIZE) {
          yield { kind: 'text-delta', text: step.text.slice(start, start + TEXT_DELTA_CHUNK_SIZE) }
        }
        yield { kind: 'text-done' }
      } else if (step.kind === 'call') {
        yield { kind: 'tool-call', call: step.call, episode }
        await this.waitForResume(step.call.callId)
      } else {
        yield { kind: 'error', error: step.error }
      }
    }
    yield { kind: 'turn-done' }
  }

  /** 等待调用方 resume:先查缓冲(回传先于等待点到达),否则挂起直到配对的 resume。 */
  private async waitForResume(callId: string): Promise<void> {
    if (this.resumeBuffer.has(callId)) {
      this.resumeBuffer.delete(callId)
      return
    }
    // 结果内容不影响 Mock 回放(真实 provider 才把结果交给模型自纠),此处只消费「已回传」事实
    await new Promise<ToolExecutionResult>((resolve) => {
      this.pending = { callId, resolve }
    })
  }
}

/** Mock provider:id 'mock',组装层注入后面板对实现无感知(规格:可替换实现)。 */
export function createMockRuntimeProvider(): AgentRuntimeProvider {
  return {
    id: 'mock',
    createRuntime: (deps) => new MockRuntimeImpl(deps),
  }
}
