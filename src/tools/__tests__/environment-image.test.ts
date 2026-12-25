import { afterEach, describe, expect, it, vi } from 'vitest'
import { createBuiltinToolRegistry } from '../builtin'
import type { ToolExecutionContext } from '../registry'
import { createTempIdScope } from '../temp-id'

const ctx: ToolExecutionContext = {
  actorId: 'agent',
  episode: 'ep',
  store: {
    apply: () => {
      throw new Error('read-only')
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

describe('environment_image', () => {
  it('返回示意图及许可/作者', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              image: {
                url: 'https://upload.wikimedia.org/singapore.jpg',
                sourceUrl: 'https://commons.wikimedia.org/wiki/File:Singapore',
                alt: 'Singapore Indoor Stadium',
                license: 'CC BY-SA 4.0',
                author: 'Photographer',
                width: 1600,
              },
            }),
            { status: 200 },
          ),
      ),
    )
    const result = await createBuiltinToolRegistry().execute(
      { callId: 'e1', toolName: 'environment_image', input: { query: 'Singapore Indoor Stadium' } },
      ctx,
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.output).toMatchObject({
      image: { license: 'CC BY-SA 4.0' },
      attribution: { author: 'Photographer' },
    })
    expect(result.summary).toContain('示意图')
  })

  it('透传 ctx.signal 到 fetch 并在已中止时直接失败', async () => {
    const controller = new AbortController()
    let seenSignal: AbortSignal | undefined
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        seenSignal = init?.signal ?? undefined
        return new Response(
          JSON.stringify({
            image: {
              url: 'https://upload.wikimedia.org/s.jpg',
              sourceUrl: 'https://w.org',
              alt: 's',
            },
          }),
          { status: 200 },
        )
      }),
    )
    const registry = createBuiltinToolRegistry()
    const ok = await registry.execute(
      { callId: 'e-sig-1', toolName: 'environment_image', input: { query: 'Stadium' } },
      { ...ctx, signal: controller.signal },
    )
    expect(ok.ok).toBe(true)
    expect(seenSignal).toBe(controller.signal)

    controller.abort()
    const aborted = await registry.execute(
      { callId: 'e-sig-2', toolName: 'environment_image', input: { query: 'Stadium' } },
      { ...ctx, signal: controller.signal },
    )
    expect(aborted.ok).toBe(false)
    if (!aborted.ok) expect(aborted.code).toBe('execution_failed')
  })
})
