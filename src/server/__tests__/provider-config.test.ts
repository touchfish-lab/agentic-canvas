/**
 * 服务端供应商配置中心单元测试与独立 HTTP Server 热生效闭环测试。
 */

import { createServer } from 'node:http'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createProviderConfigStore,
  handleProviderSettings,
  handleProviderTest,
  isLoopbackAddress,
  maskApiKey,
  normalizeBaseURL,
} from '../provider-config.js'
import { createAgenticServer } from '../index.js'

const tempDirs: string[] = []

function makeTempConfigPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ac-provider-cfg-'))
  tempDirs.push(dir)
  return join(dir, 'provider-config.json')
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('provider-config 基础工具函数', () => {
  it('maskApiKey 脱敏显示前后片段，永不返回完整明文', () => {
    expect(maskApiKey('')).toBe('')
    expect(maskApiKey('short')).toBe('***rt')
    expect(maskApiKey('sk-deepseek-1234567890abcd')).toBe('sk-d***abcd')
  })

  it('normalizeBaseURL 仅接受 http/https 并移除末尾斜杠', () => {
    expect(normalizeBaseURL('https://api.deepseek.com/v1///')).toBe('https://api.deepseek.com/v1')
    expect(normalizeBaseURL('http://127.0.0.1:11434/v1/')).toBe('http://127.0.0.1:11434/v1')
    expect(() => normalizeBaseURL('')).toThrow()
    expect(() => normalizeBaseURL('file:///etc/passwd')).toThrow()
    expect(() => normalizeBaseURL('not-a-url')).toThrow()
  })

  it('isLoopbackAddress 准确识别本机回环与外部地址', () => {
    expect(isLoopbackAddress('127.0.0.1')).toBe(true)
    expect(isLoopbackAddress('::1')).toBe(true)
    expect(isLoopbackAddress('::ffff:127.0.0.1')).toBe(true)
    expect(isLoopbackAddress('192.168.1.25')).toBe(false)
    expect(isLoopbackAddress(undefined)).toBe(false)
  })
})

describe('createProviderConfigStore 持久化、热更新与连通性探测', () => {
  it('支持应用内保存 0600 权限落盘、脱敏读取、增量保活密钥与复用选项热切换', () => {
    const configPath = makeTempConfigPath()
    const secret = 'sk-deepseek-super-secret-9876'
    const store = createProviderConfigStore(
      {
        OPENAI_API_KEY: 'sk-env-fallback-1111',
        OPENAI_BASE_URL: 'https://api.openai.com/v1',
        VITE_AGENT_PROVIDER: 'openai-compatible',
        VITE_AGENT_MODEL: 'gpt-4o-mini',
      },
      { configPath },
    )

    // 初始回退 .env
    const initial = store.getPublicView()
    expect(initial.source).toBe('env')
    expect(initial.configured).toBe(true)
    expect(initial.providerLabel).toBe('OpenAI')
    expect(JSON.stringify(initial)).not.toContain('sk-env-fallback-1111')

    // 保存 DeepSeek 配置并落盘
    const saved = store.update({
      activePreset: 'deepseek',
      protocol: 'openai-compatible',
      baseURL: 'https://api.deepseek.com/v1/',
      model: 'deepseek-chat',
      apiKey: secret,
      reuseForSearch: true,
      reuseForVision: true,
    })
    expect(saved.source).toBe('file')
    expect(saved.providerLabel).toBe('DeepSeek')
    expect(saved.baseURL).toBe('https://api.deepseek.com/v1')
    expect(saved.hasApiKey).toBe(true)
    expect(saved.apiKeyMasked).toBe('sk-d***9876')
    expect(JSON.stringify(saved)).not.toContain(secret)

    // 验证文件权限为 0600（POSIX 环境）
    if (process.platform !== 'win32') {
      const mode = statSync(configPath).mode & 0o777
      expect(mode).toBe(0o600)
    }

    // 代理 / 联网检索 / 视觉 / 向量均已热切换为新保存的 DeepSeek 密钥
    expect(store.getProxyOptions()).toMatchObject({
      openaiKey: secret,
      openaiBaseURL: 'https://api.deepseek.com/v1',
    })
    expect(store.getWebSearchOptions().apiKey).toBe(secret)
    expect(store.getVisionOptions()).toMatchObject({
      apiKey: secret,
      baseURL: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
    })

    // 仅更新模型名且留空 apiKey 时保留原密钥，并关闭检索/视觉复用
    const updated = store.update({
      activePreset: 'deepseek',
      protocol: 'openai-compatible',
      baseURL: 'https://api.deepseek.com/v1',
      model: 'deepseek-reasoner',
      reuseForSearch: false,
      reuseForVision: false,
    })
    expect(updated.model).toBe('deepseek-reasoner')
    expect(updated.apiKeyMasked).toBe('sk-d***9876')
    expect(store.getProxyOptions().openaiKey).toBe(secret)
    expect(store.getWebSearchOptions().apiKey).toBe('sk-env-fallback-1111')
    expect(store.getVisionOptions().apiKey).toBe('sk-env-fallback-1111')

    // 重置后删除磁盘文件并自动回退至 .env
    const reset = store.resetToEnv()
    expect(reset.source).toBe('env')
    expect(reset.providerLabel).toBe('OpenAI')
    expect(store.getProxyOptions().openaiKey).toBe('sk-env-fallback-1111')
  })

  it('Ollama 本地预设无需 API Key 即可就绪并自动填充占位令牌', () => {
    const store = createProviderConfigStore({}, { configPath: makeTempConfigPath() })
    const saved = store.update({
      activePreset: 'ollama',
      protocol: 'openai-compatible',
      baseURL: 'http://127.0.0.1:11434/v1',
      model: 'qwen2.5:14b',
    })
    expect(saved.configured).toBe(true)
    expect(saved.hasApiKey).toBe(false)
    expect(store.getProxyOptions()).toMatchObject({
      openaiKey: 'ollama',
      openaiBaseURL: 'http://127.0.0.1:11434/v1',
    })
  })

  it('HTTP 处理器拦截非回环远端写入请求，且正确执行 OpenAI/Anthropic 连通性探测', async () => {
    const fetchMock = vi.fn<typeof fetch>()
    const store = createProviderConfigStore(
      {},
      { configPath: makeTempConfigPath(), fetchImpl: fetchMock },
    )

    // 远端 IP 写入返回 403
    const denied = await handleProviderSettings(
      new Request('http://127.0.0.1/api/settings/providers', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ activePreset: 'deepseek', apiKey: 'sk-hack' }),
      }),
      store,
      { remoteAddress: '192.168.1.99' },
    )
    expect(denied.status).toBe(403)
    expect(store.getPublicView().configured).toBe(false)

    // 1. OpenAI 兼容 200 成功探测
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ id: 'ok' }), { status: 200 }))
    const okRes = await handleProviderTest(
      new Request('http://127.0.0.1/api/settings/providers/test', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          activePreset: 'deepseek',
          protocol: 'openai-compatible',
          baseURL: 'https://api.deepseek.com/v1',
          model: 'deepseek-chat',
          apiKey: 'sk-test-123456',
        }),
      }),
      store,
      { remoteAddress: '127.0.0.1' },
    )
    const okBody = (await okRes.json()) as { ok: boolean; status: number; message: string }
    expect(okBody.ok).toBe(true)
    expect(okBody.status).toBe(200)
    expect(okBody.message).toContain('连接成功')
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.deepseek.com/v1/chat/completions',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ authorization: 'Bearer sk-test-123456' }),
      }),
    )

    // 2. Anthropic 协议 401 鉴权错误诊断
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { message: 'invalid x-api-key' } }), { status: 401 }),
    )
    const authFailRes = await handleProviderTest(
      new Request('http://127.0.0.1/api/settings/providers/test', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          activePreset: 'anthropic',
          protocol: 'anthropic',
          baseURL: 'https://api.anthropic.com/v1',
          model: 'claude-sonnet-4-20250514',
          apiKey: 'sk-ant-bad',
        }),
      }),
      store,
      { remoteAddress: '::1' },
    )
    const failBody = (await authFailRes.json()) as { ok: boolean; status: number; message: string }
    expect(failBody.ok).toBe(false)
    expect(failBody.status).toBe(401)
    expect(failBody.message).toContain('API Key 无效')
    expect(fetchMock).toHaveBeenLastCalledWith(
      'https://api.anthropic.com/v1/messages',
      expect.objectContaining({
        headers: expect.objectContaining({
          'x-api-key': 'sk-ant-bad',
          'anthropic-version': '2023-06-01',
        }),
      }),
    )
  })

  it('独立 Node 服务端保存配置后无需重启即可热转发 /api/openai/* 到新上游', async () => {
    let seenAuth = ''
    const upstream = createServer((req, res) => {
      seenAuth = req.headers.authorization ?? ''
      res.statusCode = 200
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ ok: true, path: req.url }))
    })
    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve))
    const upstreamPort = (upstream.address() as { port: number }).port

    const { server } = createAgenticServer({}, { providerConfigPath: makeTempConfigPath() })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const port = (server.address() as { port: number }).port

    try {
      // 未配置前请求代理返回 401
      const before = await fetch(`http://127.0.0.1:${port}/api/openai/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'deepseek-chat', messages: [] }),
      })
      expect(before.status).toBe(401)

      // 通过设置接口热写入自定义上游与密钥
      const putRes = await fetch(`http://127.0.0.1:${port}/api/settings/providers`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          activePreset: 'custom-openai',
          protocol: 'openai-compatible',
          baseURL: `http://127.0.0.1:${upstreamPort}/v1`,
          model: 'deepseek-chat',
          apiKey: 'sk-hot-reload-7777',
        }),
      })
      expect(putRes.status).toBe(200)

      // 无需重启服务，立刻转发至新上游并携带新密钥
      const after = await fetch(`http://127.0.0.1:${port}/api/openai/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'deepseek-chat', messages: [] }),
      })
      expect(after.status).toBe(200)
      expect(seenAuth).toBe('Bearer sk-hot-reload-7777')
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
      await new Promise<void>((resolve) => upstream.close(() => resolve()))
    }
  })
})
