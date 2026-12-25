import { afterEach, describe, expect, it, vi } from 'vitest'
import { createBuiltinToolRegistry } from '../builtin'
import type { ToolExecutionContext } from '../registry'
import { createTempIdScope } from '../temp-id'

const ctx: ToolExecutionContext = {
  actorId: 'agent',
  episode: 'ep',
  store: {
    apply: () => {
      throw new Error('no')
    },
    getDocument: () => ({
      schemaVersion: 1,
      id: 'd',
      title: 'd',
      elements: {},
      createdAt: 0,
      updatedAt: 0,
    }),
  },
  tempIds: createTempIdScope(() => 'id'),
}

afterEach(() => vi.unstubAllGlobals())

describe('generate_image', () => {
  it('调用同源 image-gen 并返回 generated URL', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ url: '/api/generated/img-1.png' }), { status: 200 }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const result = await createBuiltinToolRegistry().execute(
      {
        callId: 'g1',
        toolName: 'generate_image',
        input: { prompt: 'poster', width: 832, height: 1216 },
      },
      ctx,
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.output).toMatchObject({ image: { url: '/api/generated/img-1.png' } })
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/image-gen',
      expect.objectContaining({ method: 'POST' }),
    )
  })

  it('服务端未配置时透传明确错误', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: '未配置 COMFYUI_BASE_URL' }), { status: 503 }),
      ),
    )
    const result = await createBuiltinToolRegistry().execute(
      { callId: 'g2', toolName: 'generate_image', input: { prompt: 'poster' } },
      ctx,
    )
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.message).toContain('COMFYUI_BASE_URL')
  })

  it('透传 ctx.signal 到 fetch 并在已中止时直接失败', async () => {
    const controller = new AbortController()
    let seenSignal: AbortSignal | undefined
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        seenSignal = init?.signal ?? undefined
        return new Response(JSON.stringify({ url: '/api/generated/img-2.png' }), { status: 200 })
      }),
    )
    const registry = createBuiltinToolRegistry()
    const ok = await registry.execute(
      { callId: 'g-sig-1', toolName: 'generate_image', input: { prompt: 'poster' } },
      { ...ctx, signal: controller.signal },
    )
    expect(ok.ok).toBe(true)
    expect(seenSignal).toBe(controller.signal)

    controller.abort()
    const aborted = await registry.execute(
      { callId: 'g-sig-2', toolName: 'generate_image', input: { prompt: 'poster' } },
      { ...ctx, signal: controller.signal },
    )
    expect(aborted.ok).toBe(false)
    if (!aborted.ok) expect(aborted.code).toBe('execution_failed')
  })
})
