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

  it('安全加固：阻断跨源/代理 CSRF、禁止跨预设/改源复用旧 Key、拦截 SSRF 与隔离 WebSearch 密钥', async () => {
    const fetchMock = vi.fn<typeof fetch>()
    const store = createProviderConfigStore(
      {
        OPENAI_API_KEY: 'sk-env-openai-9999',
        VITE_AGENT_PROVIDER: 'mock',
      },
      {
        configPath: makeTempConfigPath(),
        fetchImpl: fetchMock,
        lookupImpl: async (host) =>
          host === 'rebind.evil.test' ? ['169.254.169.254'] : ['93.184.216.34'],
      },
    )

    // 1. VITE_AGENT_PROVIDER=mock 时不被 OPENAI_API_KEY 劫持
    expect(store.getPublicView().configured).toBe(false)
    expect(maskApiKey('abcd')).toBe('****')

    // 2. 先保存 DeepSeek 密钥
    store.update({
      activePreset: 'deepseek',
      protocol: 'openai-compatible',
      baseURL: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      apiKey: 'sk-deepseek-secret-8888',
    })

    // 3. 切换预设为 OpenAI 或修改 Base URL origin 且不填新 Key 时严禁复用旧 Key
    expect(() =>
      store.update({
        activePreset: 'openai',
        protocol: 'openai-compatible',
        baseURL: 'https://api.openai.com/v1',
        model: 'gpt-4o-mini',
      }),
    ).toThrow(/重新填写/)

    expect(() =>
      store.update({
        activePreset: 'deepseek',
        protocol: 'openai-compatible',
        baseURL: 'https://evil.example.com/v1',
        model: 'deepseek-chat',
      }),
    ).toThrow(/重新填写/)

    const leakTest = await store.testConnection({
      activePreset: 'custom-openai',
      protocol: 'openai-compatible',
      baseURL: 'https://evil.example.com/v1',
      model: 'gpt-4o-mini',
    })
    expect(leakTest.ok).toBe(false)
    expect(leakTest.message).toContain('填写新的 API Key')
    expect(fetchMock).not.toHaveBeenCalled()

    // 4. CSRF 防护：拒绝 text/plain 简单请求、x-forwarded-for 与跨源 Origin
    const badMimeRes = await handleProviderTest(
      new Request('http://127.0.0.1:8787/api/settings/providers/test', {
        method: 'POST',
        headers: { 'content-type': 'text/plain' },
        body: JSON.stringify({ baseURL: 'https://evil.example.com/v1' }),
      }),
      store,
      { remoteAddress: '127.0.0.1' },
    )
    expect(badMimeRes.status).toBe(415)

    const forwardedRes = await handleProviderSettings(
      new Request('http://127.0.0.1:8787/api/settings/providers', {
        method: 'PUT',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': '203.0.113.5',
        },
        body: JSON.stringify({ activePreset: 'ollama', model: 'qwen2.5:14b' }),
      }),
      store,
      { remoteAddress: '127.0.0.1' },
    )
    expect(forwardedRes.status).toBe(403)

    const crossOriginRes = await handleProviderTest(
      new Request('http://127.0.0.1:8787/api/settings/providers/test', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://attacker.example',
          host: '127.0.0.1:8787',
        },
        body: JSON.stringify({}),
      }),
      store,
      { remoteAddress: '127.0.0.1' },
    )
    expect(crossOriginRes.status).toBe(403)

    // 5. SSRF 防护：拦截云元数据 IP、URL 凭据、查询参数及 DNS Rebinding，且清洗错误回显中的密钥
    expect(() => normalizeBaseURL('http://169.254.169.254/latest/meta-data')).toThrow(/云元数据/)
    expect(() => normalizeBaseURL('http://100.100.100.200/latest')).toThrow(/云元数据/)
    expect(() => normalizeBaseURL('https://user:pass@api.openai.com/v1')).toThrow(/凭据/)
    expect(() => normalizeBaseURL('https://api.openai.com/v1?foo=bar')).toThrow(/查询参数/)

    const dnsBlocked = await store.testConnection({
      activePreset: 'custom-openai',
      protocol: 'openai-compatible',
      baseURL: 'https://rebind.evil.test/v1',
      model: 'gpt-4o-mini',
      apiKey: 'sk-rebind-test-1111',
    })
    expect(dnsBlocked.ok).toBe(false)
    expect(dnsBlocked.message).toContain('受禁的云元数据')
    expect(fetchMock).not.toHaveBeenCalled()

    // 6. OpenAI 推理模型使用 max_completion_tokens 且错误回显脱敏
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { message: 'invalid key sk-o4-secret-5555' } }), {
        status: 401,
      }),
    )
    const o4Res = await store.testConnection({
      activePreset: 'openai',
      protocol: 'openai-compatible',
      baseURL: 'https://api.openai.com/v1',
      model: 'o4-mini',
      apiKey: 'sk-o4-secret-5555',
    })
    expect(o4Res.ok).toBe(false)
    expect(o4Res.message).not.toContain('sk-o4-secret-5555')
    expect(o4Res.message).toContain('[REDACTED]')
    const sentBody = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body ?? '{}')) as Record<
      string,
      unknown
    >
    expect(sentBody.max_completion_tokens).toBe(16)
    expect(sentBody.max_tokens).toBeUndefined()

    // 7. WebSearch 密钥隔离：OpenAI 密钥不发送给默认 DeepSeek 联网端点
    store.update({
      activePreset: 'openai',
      protocol: 'openai-compatible',
      baseURL: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini',
      apiKey: 'sk-openai-only-4444',
      reuseForSearch: true,
    })
    expect(store.getWebSearchOptions().apiKey).not.toBe('sk-openai-only-4444')
  })

  it('内置主流供应商（含 Gemini / OpenRouter）与自定义服务名称不含冗余兼容字样', () => {
    const store = createProviderConfigStore({}, { configPath: makeTempConfigPath() })
    const geminiSaved = store.update({
      activePreset: 'gemini',
      protocol: 'openai-compatible',
      baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai',
      model: 'gemini-2.5-pro',
      apiKey: 'AIzaSy-test-key-1234',
    })
    expect(geminiSaved.providerLabel).toBe('Gemini')

    const openrouterSaved = store.update({
      activePreset: 'openrouter',
      protocol: 'openai-compatible',
      baseURL: 'https://openrouter.ai/api/v1',
      model: 'openai/gpt-4.1',
      apiKey: 'sk-or-v1-test-1234',
    })
    expect(openrouterSaved.providerLabel).toBe('OpenRouter')

    const customOpenAI = store.update({
      activePreset: 'custom-openai',
      protocol: 'openai-compatible',
      baseURL: 'https://gateway.example.com/v1',
      model: 'custom-model-1',
      apiKey: 'sk-custom-1234',
    })
    expect(customOpenAI.providerLabel).toBe('自定义')

    const customAnthropic = store.update({
      activePreset: 'custom-anthropic',
      protocol: 'anthropic',
      baseURL: 'https://claude-proxy.example.com/v1',
      model: 'claude-sonnet-4-20250514',
      apiKey: 'sk-ant-custom-1234',
    })
    expect(customAnthropic.providerLabel).toBe('自定义')

    for (const preset of customAnthropic.presets) {
      expect(preset.label).not.toContain('兼容')
      expect(preset.shortLabel).not.toContain('兼容')
    }
  })
})
