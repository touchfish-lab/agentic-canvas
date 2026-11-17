import { afterEach, describe, expect, it, vi } from 'vitest'
import { RemoteVisionProvider, runVisionChain, type VisionProvider } from '../providers'

afterEach(() => vi.unstubAllGlobals())

describe('vision provider chain', () => {
  it('远程失败后降级到本地并保留 attempts', async () => {
    const remote: VisionProvider = {
      id: 'remote-vlm',
      kind: 'remote',
      analyze: async () => {
        throw new Error('not configured')
      },
    }
    const local: VisionProvider = {
      id: 'local-heuristic',
      kind: 'local',
      analyze: async () => ({
        provider: 'local-heuristic',
        artDirection: { composition: 'bottom' },
        rationale: ['fallback'],
      }),
    }
    const result = await runVisionChain([remote, local], 'https://example.com/a.jpg')
    expect(result.provider).toBe('local-heuristic')
    expect(result.attempts).toEqual([{ provider: 'remote-vlm', error: 'not configured' }])
  })

  it('全部失败时抛出包含 provider 的错误', async () => {
    const bad: VisionProvider = {
      id: 'bad',
      kind: 'remote',
      analyze: async () => {
        throw new Error('down')
      },
    }
    await expect(runVisionChain([bad], 'https://example.com/a.jpg')).rejects.toThrow('bad: down')
  })

  it('remote provider 解析 /api/vision JSON', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              provider: 'remote-vlm',
              artDirection: { composition: 'split', typography: 'tech' },
              caption: '科技海报',
              confidence: 0.8,
              rationale: ['left text'],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
      ),
    )
    const result = await new RemoteVisionProvider().analyze('https://example.com/a.jpg')
    expect(result.artDirection).toMatchObject({ composition: 'split', typography: 'tech' })
    expect(result.caption).toBe('科技海报')
  })
})
