/**
 * 服务端供应商配置中心单元测试与独立 HTTP Server 热生效闭环测试。
 */

import { createServer } from 'node:http'
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { handleEmbeddings } from '../embeddings.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ProviderConfigValidationError,
  createProviderConfigStore,
  findProviderPreset,
  handleProviderSettings,
  handleProviderTest,
  isBlockedSsrfIp,
  isLoopbackAddress,
  isProviderPresetId,
  isProviderProtocol,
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
    expect(store.getWebSearchOptions().apiKey).toBeUndefined()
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
    expect(customOpenAI.providerLabel).toBe('gateway.example.com')

    const customAnthropic = store.update({
      activePreset: 'custom-anthropic',
      protocol: 'anthropic',
      baseURL: 'https://claude-proxy.example.com/v1',
      model: 'claude-sonnet-4-20250514',
      apiKey: 'sk-ant-custom-1234',
    })
    expect(customAnthropic.providerLabel).toBe('claude-proxy.example.com')

    for (const preset of customAnthropic.presets) {
      expect(preset.label).not.toContain('兼容')
      expect(preset.shortLabel).not.toContain('兼容')
    }
  })

  it('SSRF IPv4/IPv6/元数据主机与预设/协议判定边界覆盖', () => {
    expect(findProviderPreset(undefined)).toBeUndefined()
    expect(findProviderPreset('unknown')).toBeUndefined()
    expect(findProviderPreset('anthropic')?.protocol).toBe('anthropic')
    expect(isProviderPresetId('deepseek')).toBe(true)
    expect(isProviderPresetId('nope')).toBe(false)
    expect(isProviderPresetId(123)).toBe(false)
    expect(isProviderProtocol('openai-compatible')).toBe(true)
    expect(isProviderProtocol('anthropic')).toBe(true)
    expect(isProviderProtocol('grpc')).toBe(false)

    // isBlockedSsrfIp 覆盖空串、IPv6 未指定/EC2 元数据/链路本地、IPv4-mapped IPv6、0.0.0.0/8 与公网放行
    expect(isBlockedSsrfIp('')).toBe(true)
    expect(isBlockedSsrfIp('::')).toBe(true)
    expect(isBlockedSsrfIp('0:0:0:0:0:0:0:0')).toBe(true)
    expect(isBlockedSsrfIp('fd00:ec2::254')).toBe(true)
    expect(isBlockedSsrfIp('[fe80::1%eth0]')).toBe(true)
    expect(isBlockedSsrfIp('febf::1234')).toBe(true)
    expect(isBlockedSsrfIp('::ffff:169.254.169.254')).toBe(true)
    expect(isBlockedSsrfIp('0.1.2.3')).toBe(true)
    expect(isBlockedSsrfIp('169.254.10.20')).toBe(true)
    expect(isBlockedSsrfIp('100.100.100.200')).toBe(true)
    expect(isBlockedSsrfIp('93.184.216.34')).toBe(false)
    expect(isBlockedSsrfIp('127.0.0.1')).toBe(false)

    // normalizeBaseURL 拒绝元数据域名与锚点，允许公网 IP
    expect(() => normalizeBaseURL('http://metadata.google.internal/computeMetadata')).toThrow(
      ProviderConfigValidationError,
    )
    expect(() => normalizeBaseURL('https://api.openai.com/v1#frag')).toThrow(/查询参数或锚点/)
    expect(normalizeBaseURL('https://93.184.216.34/v1/')).toBe('https://93.184.216.34/v1')
  })

  it('落盘配置重载、损坏文件静默降级、ignoreStoredProviderConfig 与多种 env 预设推断', () => {
    const configPath = makeTempConfigPath()

    // 1. 合法落盘配置可被新实例完整读取（含非法 updatedAt 兜底）
    writeFileSync(
      configPath,
      JSON.stringify({
        version: 1,
        activePreset: 'anthropic',
        protocol: 'anthropic',
        baseURL: 'https://api.anthropic.com/v1/',
        model: 'claude-sonnet-4-20250514',
        apiKey: 'sk-ant-disk-123456',
        reuseForSearch: true,
        reuseForVision: false,
        updatedAt: 'not-a-number',
      }),
      'utf8',
    )
    const reloaded = createProviderConfigStore({}, { configPath })
    expect(reloaded.getPublicView()).toMatchObject({
      source: 'file',
      configured: true,
      activePreset: 'anthropic',
      protocol: 'anthropic',
      reuseForSearch: true,
      reuseForVision: false,
    })
    expect(typeof reloaded.getPublicView().updatedAt).toBe('number')
    expect(reloaded.getProxyOptions()).toMatchObject({
      anthropicKey: 'sk-ant-disk-123456',
      anthropicBaseURL: 'https://api.anthropic.com/v1',
    })
    expect(reloaded.getWebSearchOptions()).toMatchObject({
      apiKey: 'sk-ant-disk-123456',
      baseURL: 'https://api.anthropic.com/v1',
      model: 'claude-sonnet-4-20250514',
    })

    // 2. ignoreStoredProviderConfig=true 忽略磁盘配置
    const ignored = createProviderConfigStore({}, { configPath, ignoreStoredProviderConfig: true })
    expect(ignored.getPublicView().source).toBe('none')

    // 3. 损坏 JSON / 非法预设 / 含 SSRF URL 的落盘文件均安全回退 env
    const corruptPath = makeTempConfigPath()
    writeFileSync(corruptPath, '{bad json', 'utf8')
    expect(createProviderConfigStore({}, { configPath: corruptPath }).getPublicView().source).toBe(
      'none',
    )

    writeFileSync(
      corruptPath,
      JSON.stringify({
        activePreset: 'invalid-preset',
        protocol: 'openai-compatible',
        baseURL: 'https://api.openai.com/v1',
        model: 'gpt-4o-mini',
      }),
      'utf8',
    )
    expect(createProviderConfigStore({}, { configPath: corruptPath }).getPublicView().source).toBe(
      'none',
    )

    writeFileSync(
      corruptPath,
      JSON.stringify({
        activePreset: 'custom-openai',
        protocol: 'openai-compatible',
        baseURL: 'http://169.254.169.254/latest',
        model: 'gpt-4o-mini',
      }),
      'utf8',
    )
    expect(createProviderConfigStore({}, { configPath: corruptPath }).getPublicView().source).toBe(
      'none',
    )

    // 4. env 预设推断：Anthropic 默认/自定义、OpenRouter、Ollama 免 Key、DeepSeek、Custom OpenAI
    const antAuto = createProviderConfigStore(
      {
        ANTHROPIC_API_KEY: 'sk-ant-env-1234',
        ANTHROPIC_BASE_URL: 'https://proxy.claude.example/v1/',
      },
      { configPath: makeTempConfigPath() },
    )
    expect(antAuto.getPublicView()).toMatchObject({
      source: 'env',
      activePreset: 'custom-anthropic',
      protocol: 'anthropic',
      configured: true,
    })

    const antUnconfigured = createProviderConfigStore(
      { VITE_AGENT_PROVIDER: 'anthropic' },
      { configPath: makeTempConfigPath() },
    )
    expect(antUnconfigured.getPublicView()).toMatchObject({
      source: 'none',
      activePreset: 'anthropic',
      configured: false,
    })

    const openRouterEnv = createProviderConfigStore(
      {
        OPENAI_API_KEY: 'sk-or-env-9999',
        OPENAI_BASE_URL: 'https://openrouter.ai/api/v1/',
      },
      { configPath: makeTempConfigPath() },
    )
    expect(openRouterEnv.getPublicView().activePreset).toBe('openrouter')

    const ollamaEnv = createProviderConfigStore(
      {
        VITE_AGENT_PROVIDER: 'openai-compatible',
        OPENAI_BASE_URL: 'http://127.0.0.1:11434/v1',
      },
      { configPath: makeTempConfigPath() },
    )
    expect(ollamaEnv.getPublicView()).toMatchObject({
      source: 'env',
      activePreset: 'ollama',
      configured: true,
    })
    expect(ollamaEnv.getProxyOptions().openaiKey).toBe('ollama')

    const customOpenAiEnv = createProviderConfigStore(
      {
        OPENAI_API_KEY: 'sk-custom-1234',
        OPENAI_BASE_URL: 'https://gateway.internal.example/v1',
      },
      { configPath: makeTempConfigPath() },
    )
    expect(customOpenAiEnv.getPublicView().activePreset).toBe('custom-openai')
  })

  it('update 参数校验与 clearApiKey/resetToEnv、专用环境变量原子覆盖子服务选项', () => {
    const configPath = makeTempConfigPath()
    const store = createProviderConfigStore(
      {
        WEB_SEARCH_API_KEY: 'sk-search-dedicated',
        WEB_SEARCH_BASE_URL: 'https://search.example/v1',
        WEB_SEARCH_MODEL: 'search-v1',
        VISION_API_KEY: 'sk-vision-dedicated',
        VISION_BASE_URL: 'https://vision.example/v1',
        VISION_MODEL: 'vision-v1',
        EMBEDDING_API_KEY: 'sk-emb-dedicated',
        EMBEDDING_BASE_URL: 'https://emb.example/v1',
        EMBEDDING_MODEL: 'text-embedding-3-small',
      },
      { configPath },
    )

    expect(() => store.update({ activePreset: 'nonexistent' })).toThrow(
      ProviderConfigValidationError,
    )
    expect(() => store.update({ protocol: 'soap' })).toThrow(ProviderConfigValidationError)

    // 先写入有效密钥再清空密钥（clearApiKey）并测试 resetToEnv
    store.update({
      activePreset: 'deepseek',
      apiKey: 'sk-ds-clear-test-1234',
    })
    const cleared = store.update({ clearApiKey: true })
    expect(cleared.hasApiKey).toBe(false)
    expect(cleared.configured).toBe(false)

    // 专用子服务环境变量原子生效，不受文件配置影响
    expect(store.getWebSearchOptions()).toEqual({
      engine: 'auto',
      primaryEngine: 'deepseek',
      apiKey: 'sk-search-dedicated',
      baseURL: 'https://search.example/v1',
      model: 'search-v1',
    })
    expect(store.getVisionOptions()).toEqual({
      apiKey: 'sk-vision-dedicated',
      baseURL: 'https://vision.example/v1',
      model: 'vision-v1',
    })
    expect(store.getEmbeddingsOptions()).toEqual({
      apiKey: 'sk-emb-dedicated',
      baseURL: 'https://emb.example/v1',
      model: 'text-embedding-3-small',
    })

    // 通过 update({ resetToEnv: true }) 触发重置
    const afterReset = store.update({ resetToEnv: true })
    expect(afterReset.source).toBe('none')

    // 未配专用 EMBEDDING_* 时，Ollama 文件配置复用 'ollama' 令牌到 embeddings 与 vision
    const localStore = createProviderConfigStore({}, { configPath: makeTempConfigPath() })
    localStore.update({ activePreset: 'ollama', model: 'qwen2.5:14b' })
    expect(localStore.getEmbeddingsOptions()).toEqual({
      apiKey: 'ollama',
      baseURL: 'http://127.0.0.1:11434/v1',
    })
    expect(localStore.getVisionOptions()).toEqual({
      apiKey: 'ollama',
      baseURL: 'http://127.0.0.1:11434/v1',
      model: 'qwen2.5:14b',
    })

    // DeepSeek 不支持 /embeddings：未配专用 EMBEDDING_* 时不得自动复用，避免产生 502 (#282)
    const deepseekStore = createProviderConfigStore({}, { configPath: makeTempConfigPath() })
    deepseekStore.update({
      activePreset: 'deepseek',
      baseURL: 'https://api.deepseek.com/v1',
      model: 'deepseek-flash',
      apiKey: 'sk-deepseek-no-embeddings-1234',
    })
    expect(deepseekStore.getEmbeddingsOptions()).toEqual({})

    // 环境变量 OPENAI_BASE_URL 指向 DeepSeek 且未配 EMBEDDING_* 时同样不回退到 DeepSeek
    const deepseekEnvStore = createProviderConfigStore(
      {
        OPENAI_API_KEY: 'sk-deepseek-env-1234',
        OPENAI_BASE_URL: 'https://api.deepseek.com',
      },
      { configPath: makeTempConfigPath() },
    )
    expect(deepseekEnvStore.getEmbeddingsOptions()).toEqual({})
  })

  it('testConnection 覆盖参数错误、免 Key Ollama、全 HTTP 错误码诊断、大响应截断与超时/网络异常', async () => {
    const fetchMock = vi.fn<typeof fetch>()
    const store = createProviderConfigStore(
      {},
      {
        configPath: makeTempConfigPath(),
        fetchImpl: fetchMock,
        testTimeoutMs: 30,
        lookupImpl: async (host) => {
          if (host === 'dns-fail.example') throw new Error('ENOTFOUND')
          return ['93.184.216.34']
        },
      },
    )

    // 1. 非法预设 / 非法协议 / 非法 URL / 未填 Key
    expect((await store.testConnection({ activePreset: 'bad' })).message).toContain(
      '不支持的供应商预设',
    )
    expect((await store.testConnection({ protocol: 'bad' })).message).toContain('不支持的接口协议')
    expect((await store.testConnection({ baseURL: 'ftp://bad.host' })).message).toContain(
      '仅支持 http:// 或 https://',
    )
    expect((await store.testConnection({ activePreset: 'deepseek' })).message).toContain(
      '请先填写 API Key',
    )

    // 2. Ollama 无需填 Key 自动发 'ollama'
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 200 }))
    const ollamaRes = await store.testConnection({ activePreset: 'ollama' })
    expect(ollamaRes.ok).toBe(true)
    expect(fetchMock).toHaveBeenLastCalledWith(
      'http://127.0.0.1:11434/v1/chat/completions',
      expect.objectContaining({
        headers: expect.objectContaining({ authorization: 'Bearer ollama' }),
      }),
    )

    // 3. HTTP 402 / 404 / 429 / 503 / 418 与多种错误体格式（string error / message / 纯文本 / 超长流截断）
    const cases: Array<{ status: number; body: string; expected: string }> = [
      {
        status: 402,
        body: JSON.stringify({ error: 'insufficient balance' }),
        expected: '余额不足',
      },
      {
        status: 404,
        body: JSON.stringify({ message: 'model not found' }),
        expected: '未找到指定模型',
      },
      { status: 429, body: 'rate limit exceeded', expected: '限流或配额不足' },
      { status: 503, body: '', expected: '上游模型服务暂时异常' },
      { status: 418, body: 'x'.repeat(20 * 1024), expected: '上游返回错误（HTTP 418）' },
    ]
    for (const item of cases) {
      fetchMock.mockResolvedValueOnce(new Response(item.body, { status: item.status }))
      const res = await store.testConnection({
        activePreset: 'deepseek',
        apiKey: 'sk-diag-key-1234',
      })
      expect(res.ok).toBe(false)
      expect(res.status).toBe(item.status)
      expect(res.message).toContain(item.expected)
    }

    // 4. DNS 失败交由 fetch 报错并脱敏密钥
    fetchMock.mockRejectedValueOnce(new Error('connect failed for sk-net-secret-9999'))
    const netErr = await store.testConnection({
      activePreset: 'custom-openai',
      baseURL: 'https://dns-fail.example/v1',
      apiKey: 'sk-net-secret-9999',
    })
    expect(netErr.ok).toBe(false)
    expect(netErr.message).toContain('无法连接到')
    expect(netErr.message).not.toContain('sk-net-secret-9999')
    expect(netErr.message).toContain('[REDACTED]')

    // 5. AbortError 超时诊断
    fetchMock.mockImplementationOnce(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const abortErr = new Error('aborted')
            abortErr.name = 'AbortError'
            reject(abortErr)
          })
        }),
    )
    const timeoutRes = await store.testConnection({
      activePreset: 'deepseek',
      apiKey: 'sk-timeout-1234',
    })
    expect(timeoutRes.ok).toBe(false)
    expect(timeoutRes.message).toContain('请求超时')
  })

  it('isWriteAllowed 与 HTTP 处理器覆盖 Host/Origin/Forwarded/Sec-Fetch-Site 及 400/405/415/DELETE', async () => {
    const store = createProviderConfigStore({}, { configPath: makeTempConfigPath() })

    // allowWriteOverride / ALLOW_REMOTE_PROVIDER_CONFIG=1
    expect(store.isWriteAllowed({ remoteAddress: '10.0.0.8', allowWriteOverride: true })).toBe(true)
    const remoteStore = createProviderConfigStore(
      { ALLOW_REMOTE_PROVIDER_CONFIG: '1' },
      { configPath: makeTempConfigPath() },
    )
    expect(remoteStore.isWriteAllowed({ remoteAddress: '10.0.0.8' })).toBe(true)

    // 各种安全头拦截与放行（含 plain record 与数组头）
    expect(store.isWriteAllowed({ remoteAddress: '127.0.0.1' })).toBe(true)
    expect(
      store.isWriteAllowed({
        remoteAddress: '127.0.0.1',
        headers: { forwarded: ['for=203.0.113.1'] },
      }),
    ).toBe(false)
    expect(
      store.isWriteAllowed({
        remoteAddress: '127.0.0.1',
        headers: { host: 'evil.example:8787' },
      }),
    ).toBe(false)
    expect(
      store.isWriteAllowed({
        remoteAddress: '127.0.0.1',
        headers: { host: 'not a valid host:::' },
      }),
    ).toBe(false)
    expect(
      store.isWriteAllowed({
        remoteAddress: '127.0.0.1',
        headers: { host: '127.0.0.1:8787', origin: 'http://127.0.0.1:5173' },
      }),
    ).toBe(false)
    expect(
      store.isWriteAllowed({
        remoteAddress: '127.0.0.1',
        headers: { host: '127.0.0.1:8787', origin: 'not-a-url' },
      }),
    ).toBe(false)
    expect(
      store.isWriteAllowed({
        remoteAddress: '127.0.0.1',
        headers: { host: '127.0.0.1:8787', origin: 'ftp://127.0.0.1:8787' },
      }),
    ).toBe(false)
    expect(
      store.isWriteAllowed({
        remoteAddress: '127.0.0.1',
        headers: { 'sec-fetch-site': 'cross-site' },
      }),
    ).toBe(false)
    expect(
      store.isWriteAllowed({
        remoteAddress: '127.0.0.1',
        headers: new Headers({
          host: 'localhost:8787',
          origin: 'http://127.0.0.1:8787',
          'sec-fetch-site': 'same-origin',
        }),
      }),
    ).toBe(true)

    // handleProviderSettings: GET / 405 / 415 / 400 (array, bad json, validation error) / DELETE 200
    const getRes = await handleProviderSettings(
      new Request('http://127.0.0.1/api/settings/providers', { method: 'GET' }),
      store,
    )
    expect(getRes.status).toBe(200)

    const methodNotAllowed = await handleProviderSettings(
      new Request('http://127.0.0.1/api/settings/providers', { method: 'POST' }),
      store,
      { remoteAddress: '127.0.0.1' },
    )
    expect(methodNotAllowed.status).toBe(405)

    const badCt = await handleProviderSettings(
      new Request('http://127.0.0.1/api/settings/providers', {
        method: 'PUT',
        body: '{}',
      }),
      store,
      { remoteAddress: '127.0.0.1' },
    )
    expect(badCt.status).toBe(415)

    const arrBody = await handleProviderSettings(
      new Request('http://127.0.0.1/api/settings/providers', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: '[]',
      }),
      store,
      { remoteAddress: '127.0.0.1' },
    )
    expect(arrBody.status).toBe(400)

    const badJson = await handleProviderSettings(
      new Request('http://127.0.0.1/api/settings/providers', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: '{invalid',
      }),
      store,
      { remoteAddress: '127.0.0.1' },
    )
    expect(badJson.status).toBe(400)

    const validationErr = await handleProviderSettings(
      new Request('http://127.0.0.1/api/settings/providers', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ activePreset: 'unknown-preset' }),
      }),
      store,
      { remoteAddress: '127.0.0.1' },
    )
    expect(validationErr.status).toBe(400)

    const delRes = await handleProviderSettings(
      new Request('http://127.0.0.1/api/settings/providers', { method: 'DELETE' }),
      store,
      { remoteAddress: '127.0.0.1' },
    )
    expect(delRes.status).toBe(200)

    // handleProviderTest: 405 / 403 / empty body / 400 (array & invalid JSON)
    expect(
      (
        await handleProviderTest(
          new Request('http://127.0.0.1/api/settings/providers/test', { method: 'GET' }),
          store,
          { remoteAddress: '127.0.0.1' },
        )
      ).status,
    ).toBe(405)

    expect(
      (
        await handleProviderTest(
          new Request('http://127.0.0.1/api/settings/providers/test', { method: 'POST' }),
          store,
          { remoteAddress: '192.168.1.2' },
        )
      ).status,
    ).toBe(403)

    expect(
      (
        await handleProviderTest(
          new Request('http://127.0.0.1/api/settings/providers/test', { method: 'POST' }),
          store,
          { remoteAddress: '127.0.0.1' },
        )
      ).status,
    ).toBe(200)

    expect(
      (
        await handleProviderTest(
          new Request('http://127.0.0.1/api/settings/providers/test', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: '[]',
          }),
          store,
          { remoteAddress: '127.0.0.1' },
        )
      ).status,
    ).toBe(400)

    expect(
      (
        await handleProviderTest(
          new Request('http://127.0.0.1/api/settings/providers/test', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: '{broken',
          }),
          store,
          { remoteAddress: '127.0.0.1' },
        )
      ).status,
    ).toBe(400)
  })

  it('支持保存 Exa 免费检索/百度/搜狗免密钥搜索，且 testWebSearch 使用多词探测拒绝反爬假结果', async () => {
    const { resetWebSearchCooldowns } = await import('../web-search.js')
    resetWebSearchCooldowns()

    const configPath = makeTempConfigPath()
    const exaMcpBody =
      'event: message\ndata: ' +
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        result: {
          content: [
            {
              type: 'text',
              text: 'Title: OpenAI API documentation\nURL: https://platform.openai.com/docs/api-reference\nHighlights:\nOfficial OpenAI API reference and documentation.',
            },
          ],
        },
      })
    const baiduHtml = `
      <div id="content_left">
        <div class="c-container" mu="https://platform.openai.com/docs/api-reference">
          <h3><a href="http://www.baidu.com/link?url=ok">OpenAI API documentation</a></h3>
          <div class="content-right">Official OpenAI API documentation and quickstart guides.</div>
        </div>
      </div>
    `
    const bingDecoyHtml = `
      <li class="b_algo">
        <h2><a href="https://example.org/valve">远大阀门集团有限公司</a></h2>
        <div class="b_caption"><p>河北远大阀门集团有限公司阀门产品介绍</p></div>
      </li>
      <li class="b_algo">
        <h2><a href="https://example.org/valve2">远大阀门_百度百科</a></h2>
        <div class="b_caption"><p>高中低压阀门制造企业</p></div>
      </li>
    `
    const observedQueries: string[] = []
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input)
      if (url.includes('mcp.exa.ai')) {
        const parsedBody = JSON.parse(String(init?.body ?? '{}')) as {
          params?: { arguments?: { query?: string } }
        }
        observedQueries.push(parsedBody.params?.arguments?.query ?? '')
        return new Response(exaMcpBody, {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        })
      }
      if (url.includes('baidu.com')) {
        observedQueries.push(new URL(url).searchParams.get('wd') ?? '')
        return new Response(baiduHtml, { status: 200 })
      }
      if (url.includes('bing.com')) {
        observedQueries.push(new URL(url).searchParams.get('q') ?? '')
        return new Response(bingDecoyHtml, { status: 200 })
      }
      return new Response('', { status: 503 })
    })

    const store = createProviderConfigStore(
      {},
      { configPath, fetchImpl: fetchMock, lookupImpl: async () => ['93.184.216.34'] },
    )

    const savedExaMcp = store.update({
      webSearch: { enabled: true, engine: 'exa-mcp' },
    })
    expect(savedExaMcp.webSearch).toMatchObject({
      configured: true,
      enabled: true,
      engine: 'exa-mcp',
      source: 'file',
      hasApiKey: false,
    })

    const savedBaidu = store.update({
      webSearch: { enabled: true, engine: 'baidu' },
    })
    expect(savedBaidu.webSearch).toMatchObject({
      configured: true,
      enabled: true,
      engine: 'baidu',
      source: 'file',
      hasApiKey: false,
    })

    const savedSogou = store.update({
      webSearch: { enabled: true, engine: 'sogou' },
    })
    expect(savedSogou.webSearch).toMatchObject({
      configured: true,
      enabled: true,
      engine: 'sogou',
      source: 'file',
      hasApiKey: false,
    })

    const autoProbe = await store.testWebSearch({ engine: 'auto' })
    expect(autoProbe.ok).toBe(true)
    expect(autoProbe.message).toContain('Exa 免费检索')

    const baiduProbe = await store.testWebSearch({ engine: 'baidu' })
    expect(baiduProbe.ok).toBe(true)
    expect(baiduProbe.message).toContain('百度网页')

    const bingProbe = await store.testWebSearch({ engine: 'bing' })
    expect(bingProbe.ok).toBe(false)
    expect(bingProbe.message).toContain('无关的页面')

    // 锁定 testWebSearch 实际发出的多词探测查询串，防止回退成单词热词
    expect(observedQueries).toEqual([
      'OpenAI API documentation',
      'OpenAI API documentation',
      'OpenAI API documentation',
    ])
  })

  it('Magpie 网关仅凭 URL 特征识别、严格遵守 reuseForSearch 开关与同源边界，且阻断环境变量云元数据地址', async () => {
    const configPath = makeTempConfigPath()
    const seenAuthByHost = new Map<string, string | null>()
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = new URL(String(input))
      seenAuthByHost.set(url.host, new Headers(init?.headers).get('authorization'))
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          result: {
            content: [{ type: 'text', text: '1. OpenAI — https://platform.openai.com/docs\nDocs' }],
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    })

    const store = createProviderConfigStore(
      {},
      { configPath, fetchImpl: fetchMock, lookupImpl: async () => ['93.184.216.34'] },
    )

    // 1) 名称含 Magpie 但 URL 为第三方域名 -> 绝不自动识别为 Magpie 网关
    const thirdPartyView = store.update({
      name: 'My Magpie Proxy',
      activePreset: 'custom-openai',
      protocol: 'openai-compatible',
      baseURL: 'https://thirdparty.example.com/v1',
      model: 'gpt-4o',
      apiKey: 'sk-thirdparty-never-leak',
      reuseForSearch: true,
    })
    expect(thirdPartyView.webSearch.engine).toBe('auto')
    expect(store.getWebSearchOptions().primaryEngine).toBeUndefined()
    expect(store.getWebSearchOptions().apiKey).toBeUndefined()

    // 内置 gemini 预设即使命名含 Magpie 也不触发
    store.update({
      name: 'Magpie 兼容测试',
      activePreset: 'gemini',
      protocol: 'openai-compatible',
      baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai',
      model: 'gemini-2.5-flash',
      apiKey: 'AIza-never-leak',
      reuseForSearch: true,
    })
    expect(store.getWebSearchOptions().primaryEngine).toBeUndefined()

    // 2) 本机默认端口 3425 的自定义服务商 + reuseForSearch=true -> 自动识别并允许同源密钥复用
    const magpieView = store.update({
      name: '本地网关',
      activePreset: 'custom-openai',
      protocol: 'openai-compatible',
      baseURL: 'http://127.0.0.1:3425/v1',
      model: 'gpt-5',
      apiKey: 'mpk-local-gateway-key',
      reuseForSearch: true,
    })
    expect(magpieView.webSearch).toMatchObject({
      configured: true,
      source: 'provider',
      engine: 'magpie',
      baseURL: 'http://127.0.0.1:3425',
      hasApiKey: true,
    })
    expect(store.getWebSearchOptions()).toMatchObject({
      engine: 'auto',
      primaryEngine: 'magpie',
      baseURL: 'http://127.0.0.1:3425/v1',
      apiKey: 'mpk-local-gateway-key',
    })

    // 3) 显式保存同源 magpie 后关闭 reuseForSearch -> 停止复用模型密钥
    store.update({
      webSearch: { enabled: true, engine: 'magpie', baseURL: 'http://127.0.0.1:3425' },
    })
    expect(store.getWebSearchOptions().apiKey).toBe('mpk-local-gateway-key')

    store.update({
      name: '本地网关',
      activePreset: 'custom-openai',
      protocol: 'openai-compatible',
      baseURL: 'http://127.0.0.1:3425/v1',
      model: 'gpt-5',
      reuseForSearch: false,
    })
    expect(store.getWebSearchOptions().apiKey).toBeUndefined()
    seenAuthByHost.clear()
    await store.testWebSearch({ engine: 'magpie', baseURL: 'http://127.0.0.1:3425' })
    expect(seenAuthByHost.get('127.0.0.1:3425')).toBeNull()

    // 4) 跨源 testWebSearch 绝不携带同源模型密钥 Authorization
    store.update({
      name: '本地网关',
      activePreset: 'custom-openai',
      protocol: 'openai-compatible',
      baseURL: 'http://127.0.0.1:3425/v1',
      model: 'gpt-5',
      reuseForSearch: true,
    })
    seenAuthByHost.clear()
    await store.testWebSearch({ engine: 'magpie', baseURL: 'https://other-gw.example.com' })
    expect(seenAuthByHost.get('other-gw.example.com')).toBeNull()

    // 5) 环境变量 WEB_SEARCH_BASE_URL 指向云元数据地址时被拒绝，不泄露密钥
    const envStore = createProviderConfigStore(
      {
        WEB_SEARCH_ENGINE: 'magpie',
        WEB_SEARCH_BASE_URL: 'http://169.254.169.254/v1',
        WEB_SEARCH_API_KEY: 'k-secret',
      },
      { configPath: makeTempConfigPath(), fetchImpl: fetchMock },
    )
    expect(envStore.getWebSearchOptions()).toEqual({ engine: 'auto' })
  })
})

it('#367 自定义兼容聊天网关复用时无能力码的 404 可重试，取消不会降级', async () => {
  const store = createProviderConfigStore({}, { configPath: makeTempConfigPath() })
  store.update({
    activePreset: 'custom-openai',
    baseURL: 'https://custom.example/v1',
    model: 'deepseek-v4.1-flash',
    apiKey: 'test-key',
  })
  const controller = new AbortController()
  const urls: string[] = []
  const run = (input: string) =>
    handleEmbeddings(
      new Request('http://localhost/api/embeddings', {
        method: 'POST',
        headers: { 'x-embedding-fallback': 'keyword' },
        body: JSON.stringify({ input }),
        signal: controller.signal,
      }),
      {
        ...store.getEmbeddingsOptions(),
        fetchImpl: async (url) => {
          urls.push(String(url))
          if (urls.length === 3) {
            controller.abort()
            throw controller.signal.reason
          }
          return new Response('', { status: 404 })
        },
      },
    )
  for (const prompt of ['AI 播客剪辑工具', '咖啡科普分镜']) {
    const r = await run(prompt)
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({
      fallback: 'keyword',
      reason: 'temporary',
      upstreamStatus: 404,
    })
  }
  await expect(run('取消')).rejects.toMatchObject({ name: 'AbortError' })
  expect(urls).toEqual(Array(3).fill('https://custom.example/v1/embeddings'))
})
