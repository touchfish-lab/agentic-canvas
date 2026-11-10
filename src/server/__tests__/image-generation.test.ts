import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { handleImageGeneration } from '../image-generation.js'

const dirs: string[] = []

afterEach(async () => {
  vi.unstubAllGlobals()
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
  delete process.env.GENERATED_ASSET_DIR
})

describe('ComfyUI image generation', () => {
  it('未配置 Base URL / workflow 时明确返回 503', async () => {
    const request = new Request('http://localhost/api/image-gen', {
      method: 'POST',
      body: JSON.stringify({ prompt: 'a poster', width: 1024, height: 1024 }),
    })
    expect((await handleImageGeneration(request, {})).status).toBe(503)
  })

  it('提交 workflow、轮询 history、下载图片并落盘', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ac-image-gen-'))
    dirs.push(dir)
    const assetDir = join(dir, 'assets')
    const workflowPath = join(dir, 'workflow.json')
    process.env.GENERATED_ASSET_DIR = assetDir
    await writeFile(
      workflowPath,
      JSON.stringify({
        '3': {
          class_type: 'KSampler',
          inputs: { text: '{{PROMPT}}', width: '{{WIDTH}}', height: '{{HEIGHT}}' },
        },
      }),
    )
    const calls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        calls.push(url)
        if (url.endsWith('/prompt')) {
          return new Response(JSON.stringify({ prompt_id: 'p1' }), { status: 200 })
        }
        if (url.includes('/history/p1')) {
          return new Response(
            JSON.stringify({
              p1: { outputs: { '9': { images: [{ filename: 'out.png', type: 'output' }] } } },
            }),
            { status: 200 },
          )
        }
        return new Response(new Uint8Array([137, 80, 78, 71]), {
          status: 200,
          headers: { 'content-type': 'image/png' },
        })
      }),
    )
    const response = await handleImageGeneration(
      new Request('http://localhost/api/image-gen', {
        method: 'POST',
        body: JSON.stringify({ prompt: 'BLG poster', width: 832, height: 1216 }),
      }),
      { baseURL: 'http://127.0.0.1:8188', workflowPath, timeoutMs: 3000 },
    )
    expect(response.status).toBe(200)
    const body = (await response.json()) as { url: string }
    expect(body.url).toMatch(/^\/api\/generated\/.+\.png$/)
    const asset = await readFile(join(assetDir, body.url.split('/').pop()!))
    expect([...asset]).toEqual([137, 80, 78, 71])
    expect(calls[0]).toContain('/prompt')
    expect(calls.some((url) => url.includes('/history/p1'))).toBe(true)
    expect(calls.some((url) => url.includes('/view?'))).toBe(true)
  })
})
