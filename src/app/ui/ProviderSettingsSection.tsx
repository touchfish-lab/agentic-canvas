/**
 * 应用内供应商与 API Key 图形化配置面板（参考 DeepSeek Harness 设置体验）：
 * - 预设芯片一键填充 Base URL、协议与常用模型；
 * - API Key 支持显隐切换与脱敏状态提示，留空保存可保留服务端已有密钥；
 * - 支持一键「测试连接」「保存并启用」「清除本地密钥」，全程免改 .env、免重启热生效。
 */

import { useState } from 'react'
import {
  FALLBACK_PROVIDER_PRESETS,
  resetProviderSettings,
  saveProviderSettings,
  testProviderConnection,
  type ProviderPreset,
  type ProviderPresetId,
  type ProviderProtocol,
  type ProviderSettingsView,
  type ProviderTestResult,
} from '../providerSettings'

export interface ProviderSettingsSectionProps {
  readonly settings: ProviderSettingsView | null
  readonly loading?: boolean
  readonly onSaved: (next: ProviderSettingsView) => void
}

interface ProviderFormDraft {
  readonly activePreset: ProviderPresetId
  readonly protocol: ProviderProtocol
  readonly baseURL: string
  readonly model: string
  readonly reuseForSearch: boolean
  readonly reuseForVision: boolean
}

function findPreset(presets: readonly ProviderPreset[], id: ProviderPresetId): ProviderPreset {
  return presets.find((item) => item.id === id) ?? presets[0]!
}

function safeOriginOf(url: string): string | null {
  try {
    return new URL(url.trim()).origin
  } catch {
    return null
  }
}

export function ProviderSettingsSection({
  settings,
  loading = false,
  onSaved,
}: ProviderSettingsSectionProps) {
  const presets =
    settings?.presets && settings.presets.length > 0 ? settings.presets : FALLBACK_PROVIDER_PRESETS
  const initialPreset = findPreset(presets, settings?.activePreset ?? 'deepseek')
  const baseValues: ProviderFormDraft = {
    activePreset: initialPreset.id,
    protocol: settings?.protocol ?? initialPreset.protocol,
    baseURL: settings?.baseURL ?? initialPreset.defaultBaseURL,
    model: settings?.model ?? initialPreset.defaultModel,
    reuseForSearch: settings?.reuseForSearch ?? true,
    reuseForVision: settings?.reuseForVision ?? true,
  }

  // 未编辑前直接派生服务端最新状态，避免在 effect 中同步 setState 引发多余重渲染
  const [draft, setDraft] = useState<ProviderFormDraft | null>(null)
  const form = draft ?? baseValues
  const { activePreset, protocol, baseURL, model, reuseForSearch, reuseForVision } = form
  const updateDraft = (patch: Partial<ProviderFormDraft>) => {
    setDraft((prev) => ({ ...(prev ?? baseValues), ...patch }))
  }

  const [apiKeyDraft, setApiKeyDraft] = useState<string>('')
  const [showKey, setShowKey] = useState(false)
  const [testing, setTesting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [testResult, setTestResult] = useState<ProviderTestResult | null>(null)
  const [statusMessage, setStatusMessage] = useState<{
    readonly kind: 'ok' | 'error'
    readonly text: string
  } | null>(null)

  const selectedPreset = findPreset(presets, activePreset)
  const busy = testing || saving || resetting
  // 首次向服务端水合配置完成前禁用表单交互，避免基于默认 DeepSeek 占位快照覆写
  const controlsDisabled = busy || (loading && settings === null)
  const canReuseSavedKey =
    settings?.hasApiKey === true &&
    activePreset === settings.activePreset &&
    protocol === settings.protocol &&
    safeOriginOf(baseURL) !== null &&
    safeOriginOf(baseURL) === safeOriginOf(settings.baseURL)

  const handleSelectPreset = (preset: ProviderPreset) => {
    updateDraft({
      activePreset: preset.id,
      protocol: preset.protocol,
      baseURL: preset.defaultBaseURL,
      model: preset.defaultModel,
    })
    setTestResult(null)
    setStatusMessage(null)
  }

  const handleTest = async () => {
    setTesting(true)
    setStatusMessage(null)
    setTestResult(null)
    try {
      const result = await testProviderConnection({
        activePreset,
        protocol,
        baseURL: baseURL.trim(),
        model: model.trim(),
        ...(apiKeyDraft.trim() !== '' ? { apiKey: apiKeyDraft.trim() } : {}),
      })
      setTestResult(result)
    } catch (error) {
      setTestResult({
        ok: false,
        latencyMs: 0,
        model: model.trim(),
        message: error instanceof Error ? error.message : '连通性检测失败',
      })
    } finally {
      setTesting(false)
    }
  }

  const handleSave = async () => {
    if (selectedPreset.requiresApiKey && apiKeyDraft.trim() === '' && !canReuseSavedKey) {
      setStatusMessage({
        kind: 'error',
        text:
          settings?.hasApiKey === true
            ? '切换供应商或修改 Base URL 后，请填写新的 API Key 再保存启用'
            : '请填写 API Key 后再保存启用',
      })
      return
    }
    setSaving(true)
    setStatusMessage(null)
    try {
      const updated = await saveProviderSettings({
        activePreset,
        protocol,
        baseURL: baseURL.trim(),
        model: model.trim(),
        ...(apiKeyDraft.trim() !== '' ? { apiKey: apiKeyDraft.trim() } : {}),
        reuseForSearch,
        reuseForVision,
      })
      setDraft(null)
      setApiKeyDraft('')
      setShowKey(false)
      setStatusMessage({
        kind: 'ok',
        text: `已保存并热生效：${updated.providerLabel} · ${updated.model}`,
      })
      onSaved(updated)
    } catch (error) {
      setStatusMessage({
        kind: 'error',
        text: error instanceof Error ? error.message : '保存供应商配置失败',
      })
    } finally {
      setSaving(false)
    }
  }

  const handleReset = async () => {
    setResetting(true)
    setStatusMessage(null)
    setTestResult(null)
    try {
      const next = await resetProviderSettings()
      setDraft(null)
      setApiKeyDraft('')
      setShowKey(false)
      setStatusMessage({
        kind: 'ok',
        text: next.configured
          ? `已清除本地密钥，当前回退至 .env（${next.providerLabel}）`
          : '已清除本地密钥，当前恢复为离线 Mock 模式',
      })
      onSaved(next)
    } catch (error) {
      setStatusMessage({
        kind: 'error',
        text: error instanceof Error ? error.message : '清除本地配置失败',
      })
    } finally {
      setResetting(false)
    }
  }

  const sourceBadge =
    settings?.source === 'file'
      ? `本地安全存储${settings.apiKeyMasked ? ` · ${settings.apiKeyMasked}` : ''}`
      : settings?.source === 'env'
        ? `环境变量 .env${settings.apiKeyMasked ? ` · ${settings.apiKeyMasked}` : ''}`
        : loading
          ? '正在同步服务端配置…'
          : '尚未配置真实密钥'

  return (
    <div className="provider-config-card" data-testid="provider-config-card">
      <div className="provider-config-head">
        <div>
          <strong>连接大模型供应商</strong>
          <span className="provider-config-source" data-testid="provider-config-source">
            {sourceBadge}
          </span>
        </div>
        {settings?.configured && (
          <span className="provider-status-pill is-ready" data-testid="provider-ready-pill">
            已就绪
          </span>
        )}
      </div>

      <div className="provider-preset-grid" role="radiogroup" aria-label="模型供应商预设">
        {presets.map((preset) => (
          <button
            key={preset.id}
            type="button"
            role="radio"
            aria-checked={activePreset === preset.id}
            data-testid={`provider-preset-${preset.id}`}
            className={`provider-preset-chip${activePreset === preset.id ? ' active' : ''}`}
            disabled={controlsDisabled}
            onClick={() => handleSelectPreset(preset)}
          >
            {preset.label}
          </button>
        ))}
      </div>
      <p className="provider-preset-hint">{selectedPreset.docHint}</p>

      <div className="settings-field-block">
        <label className="settings-field-label" htmlFor="provider-base-url">
          Base URL（接口地址）
        </label>
        <input
          id="provider-base-url"
          type="url"
          className="settings-text-input"
          data-testid="provider-base-url-input"
          placeholder={selectedPreset.defaultBaseURL}
          value={baseURL}
          disabled={controlsDisabled}
          onChange={(event) => {
            updateDraft({ baseURL: event.target.value })
            setTestResult(null)
          }}
        />
      </div>

      <div className="settings-field-block">
        <label className="settings-field-label" htmlFor="provider-api-key">
          API Key
          {canReuseSavedKey && settings !== null && (
            <span className="provider-key-saved-tag">
              已保存 {settings.apiKeyMasked}（留空保持不变）
            </span>
          )}
        </label>
        <div className="provider-key-row">
          <input
            id="provider-api-key"
            type={showKey ? 'text' : 'password'}
            className="settings-text-input"
            data-testid="provider-api-key-input"
            autoComplete="off"
            spellCheck={false}
            placeholder={
              canReuseSavedKey && settings !== null
                ? `已安全保存（${settings.apiKeyMasked}），输入新 Key 将覆盖`
                : selectedPreset.placeholderKey
            }
            value={apiKeyDraft}
            disabled={controlsDisabled}
            onChange={(event) => {
              setApiKeyDraft(event.target.value)
              setTestResult(null)
            }}
          />
          <button
            type="button"
            className="provider-key-toggle"
            data-testid="provider-key-toggle-btn"
            aria-label={showKey ? '隐藏 API Key' : '显示 API Key'}
            disabled={controlsDisabled}
            onClick={() => setShowKey((prev) => !prev)}
          >
            {showKey ? '隐藏' : '显示'}
          </button>
        </div>
      </div>

      <div className="settings-field-block">
        <label className="settings-field-label" htmlFor="provider-model-name">
          默认模型名称
        </label>
        <input
          id="provider-model-name"
          type="text"
          className="settings-text-input"
          data-testid="provider-model-input"
          placeholder={selectedPreset.defaultModel}
          value={model}
          disabled={controlsDisabled}
          onChange={(event) => {
            updateDraft({ model: event.target.value })
            setTestResult(null)
          }}
        />
        {selectedPreset.quickModels.length > 0 && (
          <div className="provider-quick-models" aria-label="常用模型快捷选择">
            {selectedPreset.quickModels.map((quickModel) => (
              <button
                key={quickModel}
                type="button"
                data-testid={`provider-quick-model-${quickModel}`}
                className={`provider-quick-chip${model.trim() === quickModel ? ' active' : ''}`}
                disabled={controlsDisabled}
                onClick={() => {
                  updateDraft({ model: quickModel })
                  setTestResult(null)
                }}
              >
                {quickModel}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="provider-reuse-row">
        <label className="provider-reuse-item">
          <input
            type="checkbox"
            className="provider-reuse-check"
            data-testid="provider-reuse-search"
            checked={reuseForSearch}
            disabled={controlsDisabled}
            onChange={(event) => updateDraft({ reuseForSearch: event.target.checked })}
          />
          <span>联网检索复用密钥</span>
        </label>
        <label className="provider-reuse-item">
          <input
            type="checkbox"
            className="provider-reuse-check"
            data-testid="provider-reuse-vision"
            checked={reuseForVision}
            disabled={controlsDisabled}
            onChange={(event) => updateDraft({ reuseForVision: event.target.checked })}
          />
          <span>视觉识图复用配置</span>
        </label>
      </div>

      <div className="provider-actions-row">
        <button
          type="button"
          className="provider-btn-secondary"
          data-testid="provider-test-btn"
          disabled={controlsDisabled || baseURL.trim() === '' || model.trim() === ''}
          onClick={() => void handleTest()}
        >
          {testing ? '测试中…' : '测试连接'}
        </button>
        <button
          type="button"
          className="provider-btn-primary"
          data-testid="provider-save-btn"
          disabled={controlsDisabled || baseURL.trim() === '' || model.trim() === ''}
          onClick={() => void handleSave()}
        >
          {saving ? '保存中…' : '保存并启用'}
        </button>
        {settings?.source === 'file' && (
          <button
            type="button"
            className="provider-btn-ghost-danger"
            data-testid="provider-reset-btn"
            disabled={controlsDisabled}
            onClick={() => void handleReset()}
          >
            {resetting ? '清除中…' : '清除密钥'}
          </button>
        )}
      </div>

      {testResult !== null && (
        <div
          className={`provider-feedback ${testResult.ok ? 'is-ok' : 'is-error'}`}
          role="status"
          data-testid="provider-test-result"
        >
          {testResult.message}
        </div>
      )}

      {statusMessage !== null && (
        <div
          className={`provider-feedback ${statusMessage.kind === 'ok' ? 'is-ok' : 'is-error'}`}
          role={statusMessage.kind === 'error' ? 'alert' : 'status'}
          data-testid="provider-save-status"
        >
          {statusMessage.text}
        </div>
      )}
    </div>
  )
}
