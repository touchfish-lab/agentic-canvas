/** 供应商请求失败的归类与可读文案(issue #165):状态码映射、错误体解析与编排/解析往返。 */

import { describe, expect, it } from 'vitest'
import {
  classifyProviderStatus,
  describeProviderError,
  extractProviderErrorDetail,
  formatProviderFailure,
  formatProviderFailureReport,
  isProviderSettingsFailure,
  parseProviderFailureMessage,
  providerHttpFailure,
  providerStreamInterrupted,
} from '../providerErrors'
import { ProviderRequestError } from '../providers/errors'

const AUTH_HEADLINE = 'API Key 未配置或无效，请到设置 → 连接大模型供应商填写'

describe('状态码到失败类别的映射', () => {
  it('401 / 403 归为鉴权失败,是唯一应提供「打开设置」的类别', () => {
    expect(classifyProviderStatus(401)).toBe('auth')
    expect(classifyProviderStatus(403)).toBe('auth')
    expect(isProviderSettingsFailure('auth')).toBe(true)
  })

  it('404 模型不存在、429 限流、5xx 服务端故障、其它 4xx 请求被拒绝', () => {
    expect(classifyProviderStatus(404)).toBe('not_found')
    expect(classifyProviderStatus(429)).toBe('rate_limited')
    expect(classifyProviderStatus(500)).toBe('server')
    expect(classifyProviderStatus(502)).toBe('server')
    expect(classifyProviderStatus(503)).toBe('server')
    expect(classifyProviderStatus(400)).toBe('rejected')
    expect(classifyProviderStatus(413)).toBe('rejected')
    expect(classifyProviderStatus(402)).toBe('rejected')
    expect(classifyProviderStatus(302)).toBe('unknown')
  })

  it('鉴权、模型、限流、服务端、网络、中断各有可读文案与对应的建议动作', () => {
    expect(
      parseProviderFailureMessage(formatProviderFailure('auth', 401, 'OPENAI_API_KEY 未配置')),
    ).toMatchObject({ headline: AUTH_HEADLINE, suggestion: expect.stringContaining('API Key') })
    expect(
      parseProviderFailureMessage(formatProviderFailure('not_found', 404, 'model not found')),
    ).toMatchObject({
      headline: expect.stringContaining('模型不存在'),
      suggestion: expect.stringContaining('模型名称'),
    })
    expect(
      parseProviderFailureMessage(formatProviderFailure('rate_limited', 429, 'rate limit')),
    ).toMatchObject({
      headline: expect.stringContaining('请求过于频繁'),
      suggestion: expect.stringContaining('重试'),
    })
    expect(
      parseProviderFailureMessage(formatProviderFailure('server', 503, 'upstream unavailable')),
    ).toMatchObject({
      headline: expect.stringContaining('暂时不可用'),
      suggestion: expect.stringContaining('重试'),
    })
    expect(
      parseProviderFailureMessage(formatProviderFailure('network', null, 'Failed to fetch')),
    ).toMatchObject({
      kind: 'network',
      headline: expect.stringContaining('无法连接'),
      suggestion: expect.stringContaining('网络'),
    })
    expect(
      parseProviderFailureMessage(formatProviderFailure('interrupted', null, '流在完成前中断')),
    ).toMatchObject({ kind: 'interrupted', headline: expect.stringContaining('连接中途断开') })
  })

  it('只有鉴权失败才建议打开设置,其余类别不提供设置入口', () => {
    const kinds = [
      'not_found',
      'rate_limited',
      'server',
      'network',
      'interrupted',
      'rejected',
      'unknown',
    ] as const
    for (const kind of kinds) expect(isProviderSettingsFailure(kind)).toBe(false)
  })
})

describe('服务端错误体解析', () => {
  it('同源代理的 { error: string } 原样取出', () => {
    expect(extractProviderErrorDetail('{"error":"OPENAI_API_KEY 未配置"}')).toBe(
      'OPENAI_API_KEY 未配置',
    )
    expect(extractProviderErrorDetail('{"error":"ANTHROPIC_API_KEY 未配置"}')).toBe(
      'ANTHROPIC_API_KEY 未配置',
    )
  })

  it('OpenAI 系与 Anthropic 的嵌套 error.message 都能取出', () => {
    expect(
      extractProviderErrorDetail(
        JSON.stringify({
          error: {
            message: 'The model `gpt-nope` does not exist or you do not have access to it.',
            type: 'invalid_request_error',
            code: 'model_not_found',
          },
        }),
      ),
    ).toBe('The model `gpt-nope` does not exist or you do not have access to it.')
    expect(
      extractProviderErrorDetail(
        JSON.stringify({
          type: 'error',
          error: { type: 'authentication_error', message: 'invalid x-api-key' },
        }),
      ),
    ).toBe('invalid x-api-key')
  })

  it('顶层 message、纯文本与 HTML 错误页标题依次回退,空响应体返回空串', () => {
    expect(extractProviderErrorDetail('{"message":"额度不足"}')).toBe('额度不足')
    expect(extractProviderErrorDetail('  upstream   timeout \n')).toBe('upstream timeout')
    expect(
      extractProviderErrorDetail(
        '<html><head><title>502 Bad Gateway</title></head><body></body></html>',
      ),
    ).toBe('502 Bad Gateway')
    expect(extractProviderErrorDetail('<html><body>oops</body></html>')).toBe('')
    expect(extractProviderErrorDetail('')).toBe('')
  })

  it('JSON 里没有可读的说明字段时,保留原始响应文本而不是丢掉信息', () => {
    expect(extractProviderErrorDetail('{"error":{"code":"invalid_api_key"}}')).toBe(
      '{"error":{"code":"invalid_api_key"}}',
    )
  })

  it('超长说明截断到 500 字并标注,不把整页内容塞进气泡', () => {
    const detail = extractProviderErrorDetail(JSON.stringify({ error: '长'.repeat(2000) }))
    expect(detail).toHaveLength(500 + '…（已截断）'.length)
    expect(detail.endsWith('…（已截断）')).toBe(true)
  })
})

describe('编排与解析往返', () => {
  it('HTTP 失败:三行文本包含可读文案、建议动作、状态码与服务端原文', () => {
    const error = providerHttpFailure(401, '{"error":"OPENAI_API_KEY 未配置"}')
    // 状态码与原始响应体仍完整保留在错误对象上(上下文超长识别等逻辑依赖它们)
    expect(error.status).toBe(401)
    expect(error.body).toBe('{"error":"OPENAI_API_KEY 未配置"}')

    expect(error.message).toBe(
      [
        AUTH_HEADLINE,
        '建议：点「打开设置」，在「连接大模型供应商」里填写 API Key 并保存，然后重试',
        '服务端返回（HTTP 401）：OPENAI_API_KEY 未配置',
      ].join('\n'),
    )
    expect(parseProviderFailureMessage(error.message)).toEqual({
      kind: 'auth',
      headline: AUTH_HEADLINE,
      suggestion: '点「打开设置」，在「连接大模型供应商」里填写 API Key 并保存，然后重试',
      status: 401,
      detail: 'OPENAI_API_KEY 未配置',
      detailLine: '服务端返回（HTTP 401）：OPENAI_API_KEY 未配置',
    })
  })

  it('响应体没有说明文字时回退到状态短语文本,再回退到占位说明', () => {
    expect(providerHttpFailure(503, '', 'Service Unavailable').message).toContain(
      '服务端返回（HTTP 503）：Service Unavailable',
    )
    const error = providerHttpFailure(503, '')
    expect(error.message).toContain('服务端返回（HTTP 503）：（响应里没有说明文字）')
    expect(parseProviderFailureMessage(error.message)).toMatchObject({
      kind: 'server',
      status: 503,
      detail: '',
    })
  })

  it('流在结束标记前中断:按连接中断归类,原始说明保留', () => {
    const error = providerStreamInterrupted('OpenAI-compatible 流在完成前中断')
    expect(error.status).toBe(502)
    expect(parseProviderFailureMessage(error.message)).toMatchObject({
      kind: 'interrupted',
      status: null,
      detail: 'OpenAI-compatible 流在完成前中断',
    })
  })

  it.each([
    '模拟供应商故障',
    '上一轮仍在执行',
    '上下文预算不足:压缩后约 10 tokens,超过 input limit 5。请缩短当前指令。',
    `${AUTH_HEADLINE}\n没有结构前缀的一行`,
    '服务端返回（HTTP abc）：伪造的状态码',
    '',
  ])('非供应商失败格式的 message 解析为 null:%j', (message) => {
    expect(parseProviderFailureMessage(message)).toBeNull()
  })
})

describe('复制错误详情', () => {
  it('包含状态码与原始错误文本', () => {
    const parts = parseProviderFailureMessage(
      providerHttpFailure(401, '{"error":"OPENAI_API_KEY 未配置"}').message,
    )!
    const report = formatProviderFailureReport(parts)
    expect(report).toContain('状态码：HTTP 401')
    expect(report).toContain('原始错误文本：OPENAI_API_KEY 未配置')
  })

  it('连接失败没有状态码时明确写出「无」,并保留原始错误文本', () => {
    const parts = parseProviderFailureMessage(
      formatProviderFailure('network', null, 'Failed to fetch'),
    )!
    const report = formatProviderFailureReport(parts)
    expect(report).toContain('状态码：无（请求没有收到服务端响应）')
    expect(report).toContain('原始错误文本：Failed to fetch')
  })
})

describe('Runtime 捕获出口 describeProviderError', () => {
  it('已带可读文案的 ProviderRequestError 原样透传', () => {
    const error = providerHttpFailure(429, '{"error":"rate limited"}')
    expect(describeProviderError(error)).toBe(error.message)
    // 工具入参解析失败的错误有自己的说明,不被改写
    expect(describeProviderError(new ProviderRequestError('入参不是合法 JSON', 502, '{'))).toBe(
      '入参不是合法 JSON',
    )
  })

  it.each([
    'Failed to fetch',
    'NetworkError when attempting to fetch resource.',
    'Load failed',
    'terminated',
  ])('连接类错误 %s 编排成网络失败的可读文案', (message) => {
    const described = describeProviderError(new TypeError(message))
    expect(described).toContain('无法连接到大模型服务')
    expect(described).toContain('建议：检查网络连接后点「重试」')
    expect(described).toContain(`连接失败：${message}`)
  })

  it('其它错误保持原文,非 Error 值转成字符串', () => {
    expect(describeProviderError(new Error('SSE 响应单行过长,已中止解析'))).toBe(
      'SSE 响应单行过长,已中止解析',
    )
    expect(describeProviderError('boom')).toBe('boom')
  })
})
