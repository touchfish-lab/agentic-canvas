/**
 * 服务商地址检测与档案测速（issue #297）。
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { diagnoseBaseUrl } from '../providerDiagnostics'
import {
  FALLBACK_PROVIDER_PRESETS,
  type ProviderProfileView,
  type ProviderSettingsView,
} from '../providerSettings'
import { ProviderSettingsSection } from '../ui/ProviderSettingsSection'

describe('diagnoseBaseUrl（#297）', () => {
  it('预设地址、localhost 和空输入不提示', () => {
    expect(diagnoseBaseUrl('')).toBeNull()
    expect(diagnoseBaseUrl('http://localhost')).toBeNull()
    expect(diagnoseBaseUrl('http://localhost:11434/v1')).toBeNull()
    expect(diagnoseBaseUrl('https://api.example.com/v1/')).toBeNull()
    for (const preset of FALLBACK_PROVIDER_PRESETS) {
      expect(diagnoseBaseUrl(preset.defaultBaseURL), preset.id).toBeNull()
    }
  })

  it('端点后缀提示纠正到版本前缀，且不区分大小写', () => {
    expect(diagnoseBaseUrl('https://api.example.com/v1/chat/completions')).toEqual({
      message: '应填写到版本前缀为止',
      corrected: 'https://api.example.com/v1',
    })
    expect(diagnoseBaseUrl('https://api.example.com/v1/Chat/Completions/')).toEqual({
      message: '应填写到版本前缀为止',
      corrected: 'https://api.example.com/v1',
    })
    expect(diagnoseBaseUrl('https://api.example.com/v1/completions')).toMatchObject({
      corrected: 'https://api.example.com/v1',
    })
    expect(diagnoseBaseUrl('https://api.example.com/v1/responses')).toMatchObject({
      corrected: 'https://api.example.com/v1',
    })
    expect(diagnoseBaseUrl('https://api.example.com/v1/messages')).toMatchObject({
      corrected: 'https://api.example.com/v1',
    })
    expect(diagnoseBaseUrl('https://api.example.com/v1/embeddings')).toMatchObject({
      corrected: 'https://api.example.com/v1',
    })
    expect(diagnoseBaseUrl('https://api.example.com/models')).toEqual({
      message: '应填写到版本前缀为止',
      corrected: 'https://api.example.com',
    })
  })

  it('查询参数、片段、账号密码和首尾空白可以纠正；协议错误和无法解析则不能', () => {
    expect(diagnoseBaseUrl('https://api.example.com/v1?key=1')).toEqual({
      message: '地址不应包含查询参数',
      corrected: 'https://api.example.com/v1',
    })
    expect(diagnoseBaseUrl('https://api.example.com/v1#frag')).toEqual({
      message: '地址不应包含片段',
      corrected: 'https://api.example.com/v1',
    })
    expect(diagnoseBaseUrl('https://user:secret@api.example.com/v1')).toEqual({
      message: '地址不应包含账号密码',
      corrected: 'https://api.example.com/v1',
    })
    expect(diagnoseBaseUrl('  https://api.example.com/v1  ')).toEqual({
      message: '地址首尾有空白',
      corrected: 'https://api.example.com/v1',
    })
    expect(diagnoseBaseUrl('ftp://api.example.com/v1')).toEqual({
      message: '只支持 http 或 https 协议',
    })
    expect(diagnoseBaseUrl('not a url')).toEqual({ message: '地址无法解析' })
  })
})

const profile: ProviderProfileView = {
  id: 'p1',
  name: '公司网关',
  preset: 'custom-openai',
  protocol: 'openai-compatible',
  baseURL: 'https://gateway.example.com/v1',
  model: 'gpt-4o',
  models: ['gpt-4o'],
  hasApiKey: true,
  apiKeyMasked: 'sk-***88',
  reuseForSearch: false,
  reuseForVision: false,
  updatedAt: 1,
}

function settings(): ProviderSettingsView {
  return {
    configured: true,
    source: 'file',
    activeProfileId: profile.id,
    activePreset: profile.preset,
    providerLabel: profile.name,
    protocol: profile.protocol,
    baseURL: profile.baseURL,
    model: profile.model,
    hasApiKey: true,
    apiKeyMasked: profile.apiKeyMasked,
    reuseForSearch: false,
    reuseForVision: false,
    profiles: [profile],
    presets: FALLBACK_PROVIDER_PRESETS,
  }
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('服务商设置里的地址提示与测速（#297）', () => {
  it('提示地址问题，一键纠正写回输入框，不挡住保存按钮', () => {
    render(<ProviderSettingsSection settings={settings()} onSaved={vi.fn()} />)
    expect(screen.queryByTestId('provider-base-url-diagnosis')).toBeNull()
    const input = screen.getByTestId('provider-base-url-input') as HTMLInputElement
    fireEvent.change(input, {
      target: { value: 'https://api.example.com/v1/chat/completions' },
    })
    const note = screen.getByTestId('provider-base-url-diagnosis')
    expect(note.getAttribute('role')).toBe('status')
    expect(note.textContent).toContain('应填写到版本前缀为止')
    expect(screen.getByTestId('provider-save-btn')).toBeTruthy()
    fireEvent.click(screen.getByTestId('provider-base-url-correct'))
    expect(input.value).toBe('https://api.example.com/v1')
    expect(screen.queryByTestId('provider-base-url-diagnosis')).toBeNull()
  })

  it('无法纠正的地址不显示纠正按钮', () => {
    render(<ProviderSettingsSection settings={settings()} onSaved={vi.fn()} />)
    fireEvent.change(screen.getByTestId('provider-base-url-input'), {
      target: { value: 'ftp://files.example.com/v1' },
    })
    expect(screen.getByTestId('provider-base-url-diagnosis').textContent).toContain(
      '只支持 http 或 https 协议',
    )
    expect(screen.queryByTestId('provider-base-url-correct')).toBeNull()
  })

  it('已保存档案测速成功或失败都不改当前表单', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { profileId?: string }
      expect(body.profileId).toBe('p1')
      expect(body).not.toHaveProperty('apiKey')
      return new Response(
        JSON.stringify({
          ok: true,
          status: 200,
          latencyMs: 86,
          model: 'gpt-4o',
          message: '连接成功',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    })
    render(<ProviderSettingsSection settings={settings()} onSaved={vi.fn()} />)
    const baseUrl = screen.getByTestId('provider-base-url-input') as HTMLInputElement
    fireEvent.change(baseUrl, { target: { value: 'https://draft.example.com/v1' } })
    fireEvent.click(screen.getByTestId('saved-provider-ping-p1'))
    expect(await screen.findByTestId('saved-provider-ping-result-p1')).toHaveTextContent('86 ms')
    expect(baseUrl.value).toBe('https://draft.example.com/v1')
    expect(screen.getByText('gpt-4o')).toBeTruthy()
    expect(screen.queryByTestId('provider-test-result')).toBeNull()
    fetchSpy.mockRestore()

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: false,
          status: 401,
          latencyMs: 40,
          model: 'gpt-4o',
          message: '密钥无效',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    )
    fireEvent.click(screen.getByTestId('saved-provider-ping-p1'))
    expect(await screen.findByTestId('saved-provider-ping-result-p1')).toHaveTextContent('密钥无效')
    expect(baseUrl.value).toBe('https://draft.example.com/v1')
  })

  it('测速进行中按钮禁用', async () => {
    let release: (response: Response) => void = () => {}
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve
        }),
    )
    render(<ProviderSettingsSection settings={settings()} onSaved={vi.fn()} />)
    const button = screen.getByTestId('saved-provider-ping-p1')
    fireEvent.click(button)
    expect(button).toBeDisabled()
    expect(button.textContent).toBe('测速中…')
    release(
      new Response(
        JSON.stringify({ ok: true, latencyMs: 12, model: 'gpt-4o', message: '连接成功' }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    )
    await waitFor(() => {
      expect(button).not.toBeDisabled()
    })
  })
})
