import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VisionChainResult, VisionProvider } from '../../canvas/visual/providers'
import {
  analyzeReferenceHandler,
  analyzeReferenceTool,
  wrapProvidersWithSignal,
} from '../builtin/analyze-reference'
import type { ToolExecutionContext } from '../registry'
import { createTempIdScope } from '../temp-id'

const mockCreateVisionProviders = vi.fn(() => [])
const mockRunVisionChain = vi.fn<() => Promise<VisionChainResult>>()

vi.mock('../../canvas/visual/providers', () => ({
  createVisionProviders: () => mockCreateVisionProviders(),
  runVisionChain: () => mockRunVisionChain(),
}))

const ctx: ToolExecutionContext = {
  actorId: 'agent',
  episode: 'ep-analyze',
  store: {
    apply: () => {
      throw new Error('analyze_reference 为只读工具，不应写入 store')
    },
    getDocument: () => ({
      schemaVersion: 1,
      id: 'doc-analyze',
      title: 'doc',
      elements: {},
      createdAt: 0,
      updatedAt: 0,
    }),
  },
  tempIds: createTempIdScope(() => 'id'),
}

beforeEach(() => {
  mockCreateVisionProviders.mockReset().mockReturnValue([])
  mockRunVisionChain.mockReset()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('analyze_reference 工具', () => {
  it('execute 与 dryRun 一致拒绝非字符串、空字符串与非 http(s) 协议 URL', async () => {
    for (const badInput of [
      {},
      { imageUrl: '   ' },
      { imageUrl: 'javascript:alert(1)' },
      { imageUrl: 'file:///etc/passwd' },
      { imageUrl: 'ftp://example.com/a.png' },
    ]) {
      const call = { callId: 'c-bad', toolName: analyzeReferenceTool.name, input: badInput }
      const execRes = await analyzeReferenceHandler.execute(call, ctx)
      expect(execRes.ok).toBe(false)
      if (!execRes.ok) {
        expect(execRes.code).toBe('invalid_params')
        expect(execRes.path).toBe('/imageUrl')
      }

      const dryRes = await analyzeReferenceHandler.dryRun(call, ctx)
      expect(dryRes.kind).toBe('error')
      if (dryRes.kind === 'error') {
        expect(dryRes.error.code).toBe('invalid_params')
        expect(dryRes.error.path).toBe('/imageUrl')
      }
    }
    expect(mockRunVisionChain).not.toHaveBeenCalled()
  })

  it('dryRun 对合法 http(s) URL 返回只读空变更计划', async () => {
    const dryRes = await analyzeReferenceHandler.dryRun(
      {
        callId: 'c-plan',
        toolName: analyzeReferenceTool.name,
        input: { imageUrl: '  https://example.com/ref.png  ' },
      },
      ctx,
    )
    expect(dryRes).toEqual({
      kind: 'plan',
      plan: {
        toolName: analyzeReferenceTool.name,
        callId: 'c-plan',
        creates: [],
        updates: [],
        deletes: [],
      },
    })
  })

  it('execute 成功返回远程 VLM 结果（无降级、无 caption 与 analysis）', async () => {
    const chainResult: VisionChainResult = {
      provider: 'remote-vlm',
      artDirection: { typography: 'display', composition: 'left', accent: '#2563eb' },
      rationale: ['高对比网格排版'],
      attempts: [],
    }
    mockRunVisionChain.mockResolvedValueOnce(chainResult)

    const result = await analyzeReferenceHandler.execute(
      {
        callId: 'c-vlm',
        toolName: analyzeReferenceTool.name,
        input: { imageUrl: 'https://example.com/poster.png' },
      },
      ctx,
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.affectedIds).toEqual([])
    expect(result.output).toEqual(chainResult)
    expect(result.summary).toContain('provider=remote-vlm。')
    expect(result.summary).not.toContain('降级:')
    expect(result.summary).not.toContain('画面:')
    expect(result.summary).not.toContain('尺寸 ')
    expect(result.summary).toContain('高对比网格排版')
  })

  it('execute 在降级到本地启发式且携带 caption/analysis 时摘要完整呈现', async () => {
    const chainResult: VisionChainResult = {
      provider: 'local-heuristic',
      artDirection: { typography: 'cinematic', imageTreatment: 'noir', accent: '#e11d48' },
      caption: '深色建筑夜景',
      analysis: {
        width: 1200,
        height: 800,
        aspect: 1.5,
        brightness: 0.24,
        saturation: 0.31,
        palette: ['#18202c', '#e11d48'],
        heuristic: true,
      },
      rationale: ['低亮度高对比', '冷色调主色'],
      attempts: [{ provider: 'remote-vlm', error: 'HTTP 503' }],
    }
    mockRunVisionChain.mockResolvedValueOnce(chainResult)

    const result = await analyzeReferenceHandler.execute(
      {
        callId: 'c-fallback',
        toolName: analyzeReferenceTool.name,
        input: { imageUrl: 'http://example.com/night.jpg' },
      },
      ctx,
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.summary).toContain('provider=local-heuristic(降级:remote-vlm)')
    expect(result.summary).toContain('画面:深色建筑夜景')
    expect(result.summary).toContain('尺寸 1200×800, 亮度 0.24')
    expect(result.summary).toContain('低亮度高对比; 冷色调主色')
  })

  it('execute 捕获 Error 实例与非 Error 抛出并返回 execution_failed', async () => {
    mockRunVisionChain.mockRejectedValueOnce(new Error('像素解码失败'))
    const errRes1 = await analyzeReferenceHandler.execute(
      {
        callId: 'c-err-1',
        toolName: analyzeReferenceTool.name,
        input: { imageUrl: 'https://example.com/broken.png' },
      },
      ctx,
    )
    expect(errRes1).toEqual({
      ok: false,
      toolName: analyzeReferenceTool.name,
      callId: 'c-err-1',
      code: 'execution_failed',
      message: '像素解码失败',
    })

    mockRunVisionChain.mockRejectedValueOnce('raw-failure-token')
    const errRes2 = await analyzeReferenceHandler.execute(
      {
        callId: 'c-err-2',
        toolName: analyzeReferenceTool.name,
        input: { imageUrl: 'https://example.com/broken2.png' },
      },
      ctx,
    )
    expect(errRes2).toEqual({
      ok: false,
      toolName: analyzeReferenceTool.name,
      callId: 'c-err-2',
      code: 'execution_failed',
      message: 'raw-failure-token',
    })
  })

  it('ctx.signal 中止时立刻结束分析，不阻塞等待悬挂的视觉链', async () => {
    const controller = new AbortController()
    mockRunVisionChain.mockImplementationOnce(() => new Promise<VisionChainResult>(() => {}))
    const pending = analyzeReferenceHandler.execute(
      {
        callId: 'c-abort',
        toolName: analyzeReferenceTool.name,
        input: { imageUrl: 'https://example.com/slow.png' },
      },
      { ...ctx, signal: controller.signal },
    )
    controller.abort()
    const res = await pending
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.code).toBe('execution_failed')
  })

  it('remote-vlm 因 signal 中止后不再降级调用 HeuristicVisionProvider', async () => {
    const controller = new AbortController()
    const heuristicAnalyze = vi.fn(async () => ({
      provider: 'local-heuristic',
      artDirection: { typography: 'display' as const },
      rationale: ['fallback'],
    }))
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async (_url: string, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener(
              'abort',
              () => reject(new DOMException('aborted', 'AbortError')),
              { once: true },
            )
          }),
      ),
    )

    const rawProviders: VisionProvider[] = [
      {
        id: 'remote-vlm',
        kind: 'remote',
        analyze: async () => {
          throw new Error('should be wrapped')
        },
      },
      {
        id: 'local-heuristic',
        kind: 'local',
        analyze: heuristicAnalyze,
      },
    ]
    const wrapped = wrapProvidersWithSignal(rawProviders, controller.signal)

    // 模拟真实 runVisionChain 的顺序降级行为：首个 provider 抛错后会尝试下一个 provider
    const runChain = async () => {
      const errors: string[] = []
      for (const provider of wrapped) {
        try {
          return await provider.analyze('https://example.com/abort-chain.png')
        } catch (error) {
          errors.push(error instanceof Error ? error.message : String(error))
        }
      }
      throw new Error(errors.join('; '))
    }

    const running = runChain()
    controller.abort()
    await expect(running).rejects.toThrow()
    expect(heuristicAnalyze).not.toHaveBeenCalled()
  })
})
