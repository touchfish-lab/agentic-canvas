/**
 * 应用内模型供应商与 API Key 配置面板：
 * - 提供主流模型服务预设与统一的「自定义」接口格式切换；
 * - API Key 支持显隐切换与脱敏状态提示，留空保存可保留服务端已有密钥；
 * - 支持一键「测试连接」「保存并启用」「清除密钥」，全程免改 .env、免重启热生效。
 */

import { useState, type FormEvent } from 'react'
import { buildProviderModelScopeKey } from '../modelConfigPreference'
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
  readonly extraModelsByProvider?: Readonly<Record<string, readonly string[]>>
  readonly onExtraModelsChange?: (scopeKey: string, models: readonly string[]) => void
}

interface ProviderFormDraft {
  readonly activePreset: ProviderPresetId
  readonly protocol: ProviderProtocol
  readonly baseURL: string
  readonly model: string
  readonly reuseForSearch: boolean
  readonly reuseForVision: boolean
}

function isCustomPresetId(id: ProviderPresetId): boolean {
  return id === 'custom-openai' || id === 'custom-anthropic'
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
  extraModelsByProvider,
  onExtraModelsChange,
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
  const [extraModelDraft, setExtraModelDraft] = useState<string>('')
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
  const namedPresets = presets.filter((item) => !isCustomPresetId(item.id))
  const customOpenAIPreset = findPreset(presets, 'custom-openai')
  const customAnthropicPreset = findPreset(presets, 'custom-anthropic')
  const isCustomSelected = isCustomPresetId(activePreset)
  const currentScopeKey = buildProviderModelScopeKey(activePreset, baseURL)
  const savedExtraModels = (extraModelsByProvider?.[currentScopeKey] ?? []).filter(
    (item) => item !== model.trim(),
  )

  const handleAddExtraModel = () => {
    if (onExtraModelsChange === undefined) return
    const nextModel = extraModelDraft.trim()
    if (nextModel === '' || nextModel === model.trim()) {
      setExtraModelDraft('')
      return
    }
    const existing = extraModelsByProvider?.[currentScopeKey] ?? []
    if (!existing.includes(nextModel)) {
      onExtraModelsChange(currentScopeKey, [...existing, nextModel])
    }
    setExtraModelDraft('')
  }

  const handleRemoveExtraModel = (target: string) => {
    if (onExtraModelsChange === undefined) return
    const existing = extraModelsByProvider?.[currentScopeKey] ?? []
    onExtraModelsChange(
      currentScopeKey,
      existing.filter((item) => item !== target),
    )
  }

  const busy = testing || saving || resetting
  // 首次向服务端水合配置完成前禁用表单交互，避免基于默认占位快照覆写
  const controlsDisabled = busy || (loading && settings === null)
  const canReuseSavedKey =
    settings?.hasApiKey === true &&
    activePreset === settings.activePreset &&
    protocol === settings.protocol &&
    safeOriginOf(baseURL) !== null &&
    safeOriginOf(baseURL) === safeOriginOf(settings.baseURL)
  const canSubmit = !controlsDisabled && baseURL.trim() !== '' && model.trim() !== ''
  const isBaseUrlCustomized = baseURL.trim() !== selectedPreset.defaultBaseURL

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

  const handleSelectCustom = () => {
    if (isCustomSelected) return
    handleSelectPreset(customOpenAIPreset)
  }

  const handleSelectCustomProtocol = (nextProtocol: ProviderProtocol) => {
    const targetPreset = nextProtocol === 'anthropic' ? customAnthropicPreset : customOpenAIPreset
    updateDraft({
      activePreset: targetPreset.id,
      protocol: targetPreset.protocol,
      baseURL: targetPreset.defaultBaseURL,
      model: targetPreset.defaultModel,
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

  const handleFormSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!canSubmit) return
    void handleSave()
  }

  const sourceBadge =
    settings?.source === 'file'
      ? settings.apiKeyMasked
        ? `已保存密钥 ${settings.apiKeyMasked}`
        : '已保存配置'
      : settings?.source === 'env'
        ? settings.apiKeyMasked
          ? `来自环境变量 · ${settings.apiKeyMasked}`
          : '来自环境变量'
        : loading
          ? '正在同步配置…'
          : '未配置密钥'

  const presetHint =
    FALLBACK_PROVIDER_PRESETS.find((item) => item.id === selectedPreset.id)?.docHint ??
    selectedPreset.docHint
  const supportsSearchReuse = activePreset === 'deepseek' || activePreset === 'anthropic'
  const configuredPresetId = settings?.configured ? settings.activePreset : null
  const isCustomConfigured = configuredPresetId !== null && isCustomPresetId(configuredPresetId)

  return (
    <form
      className="provider-config-card"
      data-testid="provider-config-card"
      onSubmit={handleFormSubmit}
    >
      <div className="provider-config-head">
        <div>
          <strong>服务商配置</strong>
          <span className="provider-config-source" data-testid="provider-config-source">
            {sourceBadge}
          </span>
        </div>
        {settings?.configured && (
          <span className="provider-status-pill is-ready" data-testid="provider-ready-pill">
            已连接
          </span>
        )}
      </div>

      <div className="provider-preset-grid" role="radiogroup" aria-label="模型供应商预设">
        {namedPresets.map((preset) => {
          const isConfigured = configuredPresetId === preset.id
          return (
            <button
              key={preset.id}
              type="button"
              role="radio"
              aria-checked={activePreset === preset.id}
              data-testid={`provider-preset-${preset.id}`}
              className={`provider-preset-chip${activePreset === preset.id ? ' active' : ''}${isConfigured ? ' is-configured' : ''}`}
              disabled={controlsDisabled}
              onClick={() => handleSelectPreset(preset)}
            >
              {isConfigured && (
                <span className="provider-configured-dot" aria-hidden="true" title="当前已启用" />
              )}
              <span>{preset.label}</span>
            </button>
          )
        })}
        <button
          type="button"
          role="radio"
          aria-checked={isCustomSelected}
          data-testid="provider-preset-custom"
          className={`provider-preset-chip${isCustomSelected ? ' active' : ''}${isCustomConfigured ? ' is-configured' : ''}`}
          disabled={controlsDisabled}
          onClick={handleSelectCustom}
        >
          {isCustomConfigured && (
            <span className="provider-configured-dot" aria-hidden="true" title="当前已启用" />
          )}
          <span>自定义</span>
        </button>
      </div>
      <p className="provider-preset-hint">{presetHint}</p>

      {isCustomSelected && (
        <div className="settings-field-block">
          <span className="settings-field-label">接口格式</span>
          <div className="provider-protocol-row" role="radiogroup" aria-label="接口格式">
            <button
              type="button"
              role="radio"
              aria-checked={protocol === 'openai-compatible'}
              data-testid="provider-protocol-openai"
              className={`provider-protocol-btn${protocol === 'openai-compatible' ? ' active' : ''}`}
              disabled={controlsDisabled}
              onClick={() => handleSelectCustomProtocol('openai-compatible')}
            >
              OpenAI API
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={protocol === 'anthropic'}
              data-testid="provider-protocol-anthropic"
              className={`provider-protocol-btn${protocol === 'anthropic' ? ' active' : ''}`}
              disabled={controlsDisabled}
              onClick={() => handleSelectCustomProtocol('anthropic')}
            >
              Anthropic API
            </button>
          </div>
        </div>
      )}

      <div className="settings-field-block">
        <label className="settings-field-label" htmlFor="provider-api-key">
          API Key
          {canReuseSavedKey && settings !== null && (
            <span className="provider-key-saved-tag">已保存 {settings.apiKeyMasked}</span>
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
                ? '留空沿用已保存密钥，输入新密钥可替换'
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
          模型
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
        {!isCustomSelected && selectedPreset.quickModels.length > 0 && (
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

      {onExtraModelsChange !== undefined && (
        <div className="settings-field-block">
          <label className="settings-field-label" htmlFor="provider-extra-model-input">
            备选模型
          </label>
          <div className="provider-extra-models-row">
            <input
              id="provider-extra-model-input"
              type="text"
              className="settings-text-input"
              placeholder="输入模型名后按回车或点击添加"
              value={extraModelDraft}
              disabled={controlsDisabled}
              onChange={(event) => setExtraModelDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  handleAddExtraModel()
                }
              }}
            />
            <button
              type="button"
              className="provider-key-toggle"
              disabled={controlsDisabled || extraModelDraft.trim() === ''}
              onClick={handleAddExtraModel}
            >
              添加
            </button>
          </div>
          {savedExtraModels.length > 0 && (
            <div className="provider-extra-model-list" aria-label="已添加的其他可用模型">
              {savedExtraModels.map((item) => (
                <span key={item} className="provider-extra-model-tag">
                  <span>{item}</span>
                  <button
                    type="button"
                    className="provider-extra-model-remove"
                    aria-label={`移除模型 ${item}`}
                    disabled={controlsDisabled}
                    onClick={() => handleRemoveExtraModel(item)}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="settings-field-block">
        <div className="provider-baseurl-head">
          <label className="settings-field-label" htmlFor="provider-base-url">
            接口地址
          </label>
          {isBaseUrlCustomized && (
            <button
              type="button"
              className="provider-reset-url-btn"
              disabled={controlsDisabled}
              onClick={() => {
                updateDraft({ baseURL: selectedPreset.defaultBaseURL })
                setTestResult(null)
              }}
            >
              恢复默认
            </button>
          )}
        </div>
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

      <div className="provider-reuse-row">
        {supportsSearchReuse && (
          <label className="provider-reuse-item">
            <input
              type="checkbox"
              className="provider-reuse-check"
              data-testid="provider-reuse-search"
              checked={reuseForSearch}
              disabled={controlsDisabled}
              onChange={(event) => updateDraft({ reuseForSearch: event.target.checked })}
            />
            <span>联网搜索复用此密钥</span>
          </label>
        )}
        <label className="provider-reuse-item">
          <input
            type="checkbox"
            className="provider-reuse-check"
            data-testid="provider-reuse-vision"
            checked={reuseForVision}
            disabled={controlsDisabled}
            onChange={(event) => updateDraft({ reuseForVision: event.target.checked })}
          />
          <span>图片理解复用此配置</span>
        </label>
      </div>

      <div className="provider-actions-row">
        <button
          type="button"
          className="provider-btn-secondary"
          data-testid="provider-test-btn"
          disabled={!canSubmit}
          onClick={() => void handleTest()}
        >
          {testing ? '测试中…' : '测试连接'}
        </button>
        <button
          type="submit"
          className="provider-btn-primary"
          data-testid="provider-save-btn"
          disabled={!canSubmit}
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
    </form>
  )
}
