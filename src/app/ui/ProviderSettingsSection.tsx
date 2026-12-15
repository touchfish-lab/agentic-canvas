/**
 * 应用内多服务商与模型管理面板（参考 DSH / Cherry Studio / Pi 交互）：
 * - 支持保存多个独立服务商档案（各自保存名称、接口地址、API Key 与启用模型清单），互不覆盖；
 * - 支持一键从接口地址拉取 `/models` 远端模型列表，实时搜索并勾选添加或取消；
 * - 支持测试连接、设为默认主模型、删除单个服务商与免重启热切换。
 */

import { useMemo, useState, type FormEvent } from 'react'
import { buildProviderModelScopeKey, sanitizeModelList } from '../modelConfigPreference'
import { diagnoseBaseUrl } from '../providerDiagnostics'
import '../styles/provider-diagnostics.css'
import {
  FALLBACK_PROVIDER_PRESETS,
  activateProviderProfile,
  deleteProviderProfile,
  fetchProviderModels,
  isLikelyMagpieProvider,
  resetProviderSettings,
  saveProviderSettings,
  testProviderConnection,
  type ProviderPreset,
  type ProviderPresetId,
  type ProviderProfileView,
  type ProviderProtocol,
  type ProviderSettingsView,
  type ProviderTestResult,
  type RemoteModelItem,
} from '../providerSettings'

export interface ProviderSettingsSectionProps {
  readonly settings: ProviderSettingsView | null
  readonly loading?: boolean
  readonly onSaved: (next: ProviderSettingsView) => void
  readonly extraModelsByProvider?: Readonly<Record<string, readonly string[]>>
  readonly onExtraModelsChange?: (scopeKey: string, models: readonly string[]) => void
}

interface ProviderFormDraft {
  readonly profileId: string
  readonly name: string
  readonly activePreset: ProviderPresetId
  readonly protocol: ProviderProtocol
  readonly baseURL: string
  readonly model: string
  readonly models: readonly string[]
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

function buildDraftFromProfile(
  profile: ProviderProfileView,
  extraModels?: readonly string[],
): ProviderFormDraft {
  return {
    profileId: profile.id,
    name: profile.name,
    activePreset: profile.preset,
    protocol: profile.protocol,
    baseURL: profile.baseURL,
    model: profile.model,
    models: sanitizeModelList([profile.model, ...profile.models, ...(extraModels ?? [])]),
    reuseForSearch: profile.reuseForSearch,
    reuseForVision: profile.reuseForVision,
  }
}

function buildDefaultDraft(
  settings: ProviderSettingsView | null,
  presets: readonly ProviderPreset[],
  extraModelsByProvider?: Readonly<Record<string, readonly string[]>>,
): ProviderFormDraft {
  const profiles = settings?.profiles ?? []
  const activeProfile =
    profiles.find((item) => item.id === settings?.activeProfileId) ?? profiles[0]
  if (activeProfile !== undefined) {
    return buildDraftFromProfile(activeProfile)
  }
  const initialPreset = findPreset(presets, settings?.activePreset ?? 'deepseek')
  const baseURL = settings?.baseURL ?? initialPreset.defaultBaseURL
  const model = settings?.model ?? initialPreset.defaultModel
  const legacyKey = buildProviderModelScopeKey(initialPreset.id, baseURL)
  return {
    profileId: settings?.activeProfileId ?? '__new__',
    name: settings?.providerLabel ?? initialPreset.shortLabel,
    activePreset: initialPreset.id,
    protocol: settings?.protocol ?? initialPreset.protocol,
    baseURL,
    model,
    models: sanitizeModelList([model, ...(extraModelsByProvider?.[legacyKey] ?? [])]),
    reuseForSearch: settings?.reuseForSearch ?? true,
    reuseForVision: settings?.reuseForVision ?? true,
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
  const savedProfiles = settings?.profiles ?? []
  const baseValues = buildDefaultDraft(settings, presets, extraModelsByProvider)

  const [draft, setDraft] = useState<ProviderFormDraft | null>(null)
  const form = draft ?? baseValues
  const {
    profileId,
    name,
    activePreset,
    protocol,
    baseURL,
    model,
    models,
    reuseForSearch,
    reuseForVision,
  } = form

  const updateDraft = (patch: Partial<ProviderFormDraft>) => {
    setDraft((prev) => ({ ...(prev ?? baseValues), ...patch }))
  }

  const [apiKeyDraft, setApiKeyDraft] = useState<string>('')
  const [manualModelDraft, setManualModelDraft] = useState<string>('')
  const [showKey, setShowKey] = useState(false)
  const [testing, setTesting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [fetchingModels, setFetchingModels] = useState(false)
  const [remoteModels, setRemoteModels] = useState<readonly RemoteModelItem[]>([])
  const [remoteModelsOpen, setRemoteModelsOpen] = useState(false)
  const [remoteModelSearch, setRemoteModelSearch] = useState('')
  const [remoteModelsNotice, setRemoteModelsNotice] = useState<{
    readonly kind: 'ok' | 'error'
    readonly text: string
  } | null>(null)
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
  const isNewProfile = profileId === '__new__'
  const editingProfile = isNewProfile
    ? undefined
    : savedProfiles.find((item) => item.id === profileId)
  const isEditingActiveProfile =
    editingProfile !== undefined && editingProfile.id === settings?.activeProfileId

  const busy = testing || saving || resetting || fetchingModels
  const controlsDisabled = busy || (loading && settings === null)

  const canReuseSavedKey =
    editingProfile !== undefined
      ? editingProfile.hasApiKey &&
        protocol === editingProfile.protocol &&
        safeOriginOf(baseURL) !== null &&
        safeOriginOf(baseURL) === safeOriginOf(editingProfile.baseURL)
      : !isNewProfile &&
        settings?.hasApiKey === true &&
        activePreset === settings.activePreset &&
        protocol === settings.protocol &&
        safeOriginOf(baseURL) !== null &&
        safeOriginOf(baseURL) === safeOriginOf(settings.baseURL)

  const savedKeyMask = editingProfile?.apiKeyMasked ?? settings?.apiKeyMasked ?? ''
  const canSubmit = !controlsDisabled && baseURL.trim() !== '' && model.trim() !== ''
  const isBaseUrlCustomized = baseURL.trim() !== selectedPreset.defaultBaseURL
  const presetHint =
    FALLBACK_PROVIDER_PRESETS.find((item) => item.id === selectedPreset.id)?.docHint ??
    selectedPreset.docHint
  const isMagpieGateway =
    (activePreset === 'custom-openai' || activePreset === 'custom-anthropic') &&
    isLikelyMagpieProvider(baseURL)
  const supportsSearchReuse =
    activePreset === 'deepseek' || activePreset === 'anthropic' || isMagpieGateway

  const enabledModels = sanitizeModelList([model, ...models])
  const filteredRemoteModels = useMemo(() => {
    const q = remoteModelSearch.trim().toLowerCase()
    if (q === '') return remoteModels
    return remoteModels.filter(
      (item) =>
        item.id.toLowerCase().includes(q) ||
        (item.label?.toLowerCase().includes(q) ?? false) ||
        (item.ownedBy?.toLowerCase().includes(q) ?? false),
    )
  }, [remoteModelSearch, remoteModels])

  const resetTransientFeedback = () => {
    setTestResult(null)
    setStatusMessage(null)
    setRemoteModelsNotice(null)
  }

  const handleSelectSavedProfile = (profile: ProviderProfileView) => {
    setDraft(buildDraftFromProfile(profile))
    setApiKeyDraft('')
    setShowKey(false)
    setRemoteModels([])
    setRemoteModelsOpen(false)
    setRemoteModelSearch('')
    resetTransientFeedback()
  }

  const handleStartNewProfile = () => {
    const defaultPreset = findPreset(presets, 'custom-openai')
    setDraft({
      profileId: '__new__',
      name: '',
      activePreset: defaultPreset.id,
      protocol: defaultPreset.protocol,
      baseURL: defaultPreset.defaultBaseURL,
      model: '',
      models: [],
      reuseForSearch: true,
      reuseForVision: true,
    })
    setApiKeyDraft('')
    setShowKey(false)
    setRemoteModels([])
    setRemoteModelsOpen(false)
    setRemoteModelSearch('')
    resetTransientFeedback()
  }

  const handleSelectPreset = (preset: ProviderPreset) => {
    updateDraft({
      activePreset: preset.id,
      name:
        isNewProfile || name.trim() === '' || name === selectedPreset.shortLabel
          ? preset.shortLabel
          : name,
      protocol: preset.protocol,
      baseURL: preset.defaultBaseURL,
      model: isCustomPresetId(preset.id) ? '' : preset.defaultModel,
      models: isCustomPresetId(preset.id) ? [] : [preset.defaultModel],
    })
    setRemoteModels([])
    setRemoteModelsOpen(false)
    resetTransientFeedback()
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
      baseURL: isBaseUrlCustomized ? baseURL : targetPreset.defaultBaseURL,
    })
    setRemoteModels([])
    setRemoteModelsOpen(false)
    resetTransientFeedback()
  }

  const handleToggleModel = (modelId: string) => {
    const trimmed = modelId.trim()
    if (trimmed === '') return
    const exists = enabledModels.includes(trimmed)
    if (exists) {
      const remaining = enabledModels.filter((item) => item !== trimmed)
      updateDraft({
        model: model.trim() === trimmed ? (remaining[0] ?? '') : model,
        models: remaining,
      })
      return
    }
    const nextModels = sanitizeModelList([...enabledModels, trimmed])
    updateDraft({
      model: model.trim() === '' ? trimmed : model,
      models: nextModels,
    })
  }

  const handleSetPrimaryModel = (modelId: string) => {
    updateDraft({
      model: modelId,
      models: sanitizeModelList([modelId, ...enabledModels]),
    })
    setTestResult(null)
  }

  const handleAddManualModel = () => {
    const trimmed = manualModelDraft.trim()
    if (trimmed === '') return
    const nextModels = sanitizeModelList([...enabledModels, trimmed])
    updateDraft({
      model: model.trim() === '' ? trimmed : model,
      models: nextModels,
    })
    setManualModelDraft('')
  }

  const handleFetchRemoteModels = async () => {
    if (baseURL.trim() === '') {
      setRemoteModelsNotice({ kind: 'error', text: '请先填写接口地址再获取模型列表' })
      return
    }
    setFetchingModels(true)
    setRemoteModelsNotice(null)
    try {
      const result = await fetchProviderModels({
        ...(!isNewProfile ? { profileId } : {}),
        activePreset,
        protocol,
        baseURL: baseURL.trim(),
        ...(apiKeyDraft.trim() !== '' ? { apiKey: apiKeyDraft.trim() } : {}),
      })
      if (result.ok) {
        setRemoteModels(result.models)
        setRemoteModelsOpen(result.models.length > 0)
        setRemoteModelSearch('')
        setRemoteModelsNotice({ kind: 'ok', text: result.message })
      } else {
        setRemoteModelsNotice({ kind: 'error', text: result.message })
      }
    } catch (error) {
      setRemoteModelsNotice({
        kind: 'error',
        text: error instanceof Error ? error.message : '获取模型列表失败',
      })
    } finally {
      setFetchingModels(false)
    }
  }

  const handleTest = async () => {
    setTesting(true)
    setStatusMessage(null)
    setTestResult(null)
    try {
      const result = await testProviderConnection({
        ...(!isNewProfile ? { profileId } : {}),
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
          editingProfile !== undefined || settings?.hasApiKey === true
            ? '修改接口地址或新增服务商时，请填写 API Key'
            : '请填写 API Key 后再保存启用',
      })
      return
    }
    setSaving(true)
    setStatusMessage(null)
    try {
      const trimmedModel = model.trim()
      const finalModels = sanitizeModelList([trimmedModel, ...enabledModels])
      const updated = await saveProviderSettings({
        profileId,
        ...(name.trim() !== '' ? { name: name.trim() } : {}),
        activePreset,
        protocol,
        baseURL: baseURL.trim(),
        model: trimmedModel,
        models: finalModels,
        ...(apiKeyDraft.trim() !== '' ? { apiKey: apiKeyDraft.trim() } : {}),
        reuseForSearch,
        reuseForVision,
        activate: true,
      })
      if (onExtraModelsChange !== undefined) {
        const legacyKey = buildProviderModelScopeKey(activePreset, baseURL)
        onExtraModelsChange(
          legacyKey,
          finalModels.filter((item) => item !== trimmedModel),
        )
      }
      setDraft(null)
      setApiKeyDraft('')
      setShowKey(false)
      setStatusMessage({
        kind: 'ok',
        text: `已保存并启用：${updated.providerLabel} · ${updated.model}`,
      })
      onSaved(updated)
    } catch (error) {
      setStatusMessage({
        kind: 'error',
        text: error instanceof Error ? error.message : '保存服务商配置失败',
      })
    } finally {
      setSaving(false)
    }
  }

  const handleActivateEditingProfile = async () => {
    if (editingProfile === undefined) return
    setSaving(true)
    setStatusMessage(null)
    try {
      const updated = await activateProviderProfile(editingProfile.id)
      setDraft(null)
      setStatusMessage({
        kind: 'ok',
        text: `已切换至：${updated.providerLabel} · ${updated.model}`,
      })
      onSaved(updated)
    } catch (error) {
      setStatusMessage({
        kind: 'error',
        text: error instanceof Error ? error.message : '切换服务商失败',
      })
    } finally {
      setSaving(false)
    }
  }

  const handleDeleteEditingProfile = async () => {
    if (editingProfile === undefined) return
    setResetting(true)
    setStatusMessage(null)
    setTestResult(null)
    try {
      const next = await deleteProviderProfile(editingProfile.id)
      setDraft(null)
      setApiKeyDraft('')
      setShowKey(false)
      setRemoteModels([])
      setRemoteModelsOpen(false)
      setStatusMessage({
        kind: 'ok',
        text: next.configured
          ? `已删除「${editingProfile.name}」，当前使用 ${next.providerLabel}`
          : `已删除「${editingProfile.name}」，当前恢复为离线演示`,
      })
      onSaved(next)
    } catch (error) {
      setStatusMessage({
        kind: 'error',
        text: error instanceof Error ? error.message : '删除服务商失败',
      })
    } finally {
      setResetting(false)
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
      setRemoteModels([])
      setRemoteModelsOpen(false)
      setStatusMessage({
        kind: 'ok',
        text: next.configured
          ? `已清除本地配置，当前回退至环境变量（${next.providerLabel}）`
          : '已清除本地配置，当前恢复为离线演示',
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
    editingProfile !== undefined
      ? editingProfile.apiKeyMasked
        ? `已保存密钥 ${editingProfile.apiKeyMasked}`
        : '已保存配置'
      : isNewProfile && draft !== null
        ? '新建独立服务商配置'
        : settings?.source === 'file'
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
          <strong>连接大模型供应商</strong>
          <span className="provider-config-source" data-testid="provider-config-source">
            {sourceBadge}
          </span>
        </div>
        {isEditingActiveProfile && (
          <span className="provider-status-pill is-ready" data-testid="provider-ready-pill">
            当前使用
          </span>
        )}
      </div>

      {/* 已保存的多服务商列表 + 新增入口 */}
      <div className="provider-saved-strip" aria-label="已保存的服务商">
        {savedProfiles.map((profile) => {
          const isActive = profile.id === settings?.activeProfileId
          const isSelected = !isNewProfile && profile.id === profileId
          return (
            <div key={profile.id} className="provider-saved-entry">
              <button
                type="button"
                data-testid={`saved-provider-${profile.id}`}
                className={`provider-saved-pill${isSelected ? ' selected' : ''}${isActive ? ' is-active' : ''}`}
                disabled={controlsDisabled}
                onClick={() => handleSelectSavedProfile(profile)}
              >
                {isActive && <span className="provider-configured-dot" aria-hidden="true" />}
                <span>{profile.name}</span>
                <span className="provider-saved-count">{profile.models.length}</span>
              </button>
              <ProfilePing
                key={JSON.stringify([
                  profile.updatedAt,
                  profile.baseURL,
                  profile.model,
                  profile.protocol,
                  profile.preset,
                ])}
                profile={profile}
                disabled={controlsDisabled}
              />
            </div>
          )
        })}
        <button
          type="button"
          data-testid="provider-add-profile-btn"
          className={`provider-saved-pill is-add${isNewProfile ? ' selected' : ''}`}
          disabled={controlsDisabled}
          onClick={handleStartNewProfile}
        >
          + 添加服务商
        </button>
      </div>

      <div className="provider-preset-grid" role="radiogroup" aria-label="服务商模板">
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

      {isCustomSelected ? (
        <>
          <div className="provider-form-grid">
            <div className="settings-field-block">
              <label className="settings-field-label" htmlFor="provider-profile-name">
                服务商名称
              </label>
              <input
                id="provider-profile-name"
                type="text"
                className="settings-text-input"
                data-testid="provider-name-input"
                placeholder={`如 ${selectedPreset.shortLabel}、公司代理等`}
                value={name}
                disabled={controlsDisabled}
                onChange={(event) => updateDraft({ name: event.target.value })}
              />
            </div>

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
          </div>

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
              type="text"
              inputMode="url"
              ref={(field) => validateAddressField(field)}
              autoCapitalize="none"
              spellCheck={false}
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
            <BaseUrlHint
              value={baseURL}
              disabled={controlsDisabled}
              onCorrect={(next) => {
                updateDraft({ baseURL: next })
                setTestResult(null)
              }}
            />
          </div>
        </>
      ) : (
        <div className="provider-form-grid">
          <div className="settings-field-block">
            <label className="settings-field-label" htmlFor="provider-profile-name">
              服务商名称
            </label>
            <input
              id="provider-profile-name"
              type="text"
              className="settings-text-input"
              data-testid="provider-name-input"
              placeholder={`如 ${selectedPreset.shortLabel}、公司代理等`}
              value={name}
              disabled={controlsDisabled}
              onChange={(event) => updateDraft({ name: event.target.value })}
            />
          </div>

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
              type="text"
              inputMode="url"
              ref={(field) => validateAddressField(field)}
              autoCapitalize="none"
              spellCheck={false}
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
            <BaseUrlHint
              value={baseURL}
              disabled={controlsDisabled}
              onCorrect={(next) => {
                updateDraft({ baseURL: next })
                setTestResult(null)
              }}
            />
          </div>
        </div>
      )}

      <div className="settings-field-block">
        <label className="settings-field-label" htmlFor="provider-api-key">
          API Key
          {canReuseSavedKey && savedKeyMask !== '' && (
            <span className="provider-key-saved-tag">已保存 {savedKeyMask}</span>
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
              canReuseSavedKey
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

      {/* 模型管理：一键从接口拉取勾选 + 默认主模型 + 手动添加 */}
      <div className="settings-field-block">
        <div className="provider-baseurl-head provider-models-head">
          <label className="settings-field-label" htmlFor="provider-model-name">
            模型列表
          </label>
          <button
            type="button"
            className="provider-fetch-models-btn"
            data-testid="provider-fetch-models-btn"
            disabled={controlsDisabled || baseURL.trim() === ''}
            onClick={() => void handleFetchRemoteModels()}
          >
            {fetchingModels ? '获取中…' : '从接口获取模型'}
          </button>
        </div>

        {remoteModelsNotice !== null && (
          <div
            className={`provider-models-notice ${remoteModelsNotice.kind === 'ok' ? 'is-ok' : 'is-error'}`}
          >
            <span>{remoteModelsNotice.text}</span>
            {remoteModels.length > 0 && (
              <button
                type="button"
                className="provider-reset-url-btn"
                onClick={() => setRemoteModelsOpen((prev) => !prev)}
              >
                {remoteModelsOpen ? '收起列表' : '展开选择'}
              </button>
            )}
          </div>
        )}

        {remoteModelsOpen && remoteModels.length > 0 && (
          <div className="provider-remote-models-box" data-testid="provider-remote-models-box">
            <input
              type="search"
              className="settings-text-input provider-remote-search"
              placeholder={`搜索 ${remoteModels.length} 个模型（如 flash / deepseek / claude）…`}
              value={remoteModelSearch}
              onChange={(event) => setRemoteModelSearch(event.target.value)}
            />
            <div className="provider-remote-models-list" role="listbox" aria-label="接口可用模型">
              {filteredRemoteModels.length === 0 ? (
                <div className="provider-remote-empty">没有匹配的模型</div>
              ) : (
                filteredRemoteModels.map((item) => {
                  const checked = enabledModels.includes(item.id)
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="option"
                      aria-selected={checked}
                      className={`provider-remote-model-row${checked ? ' is-checked' : ''}`}
                      onClick={() => handleToggleModel(item.id)}
                    >
                      <span className="provider-remote-model-info">
                        <strong>{item.id}</strong>
                        {item.ownedBy !== undefined && <span>{item.ownedBy}</span>}
                      </span>
                      <span className="provider-remote-model-badge">
                        {checked ? '已添加 ✓' : '+ 添加'}
                      </span>
                    </button>
                  )
                })
              )}
            </div>
          </div>
        )}

        {enabledModels.length > 0 && (
          <div className="provider-extra-model-list" aria-label="已启用的模型">
            {enabledModels.map((item) => {
              const isPrimary = item === model.trim()
              return (
                <span
                  key={item}
                  className={`provider-extra-model-tag${isPrimary ? ' is-primary' : ''}`}
                >
                  <button
                    type="button"
                    className="provider-model-select-btn"
                    title={isPrimary ? '当前为该服务商默认模型' : '点击设为默认模型'}
                    disabled={controlsDisabled}
                    onClick={() => handleSetPrimaryModel(item)}
                  >
                    <span>{item}</span>
                    {isPrimary && <em className="provider-model-default-tag">默认</em>}
                  </button>
                  {enabledModels.length > 1 && (
                    <button
                      type="button"
                      className="provider-extra-model-remove"
                      aria-label={`移除模型 ${item}`}
                      disabled={controlsDisabled}
                      onClick={() => handleToggleModel(item)}
                    >
                      ×
                    </button>
                  )}
                </span>
              )
            })}
          </div>
        )}

        <div className="provider-extra-models-row">
          <input
            id="provider-model-name"
            type="text"
            className="settings-text-input"
            data-testid="provider-model-input"
            placeholder={
              model.trim() !== ''
                ? `输入其他模型名回车添加（默认：${model}）`
                : '输入模型名称后按回车或点击添加'
            }
            value={manualModelDraft}
            disabled={controlsDisabled}
            onChange={(event) => {
              setManualModelDraft(event.target.value)
              if (model.trim() === '') {
                updateDraft({ model: event.target.value })
              }
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                handleAddManualModel()
              }
            }}
          />
          <button
            type="button"
            className="provider-key-toggle"
            disabled={controlsDisabled || manualModelDraft.trim() === ''}
            onClick={handleAddManualModel}
          >
            添加
          </button>
        </div>

        {!isCustomSelected && selectedPreset.quickModels.length > 0 && (
          <div className="provider-quick-models" aria-label="官方常用模型">
            {selectedPreset.quickModels.map((quickModel) => {
              const added = enabledModels.includes(quickModel)
              return (
                <button
                  key={quickModel}
                  type="button"
                  data-testid={`provider-quick-model-${quickModel}`}
                  className={`provider-quick-chip${added ? ' active' : ''}`}
                  disabled={controlsDisabled}
                  onClick={() => handleToggleModel(quickModel)}
                >
                  {added ? `✓ ${quickModel}` : `+ ${quickModel}`}
                </button>
              )
            })}
          </div>
        )}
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
            <span>{isMagpieGateway ? '联网搜索复用此 Magpie 网关' : '联网搜索复用此密钥'}</span>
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
        {editingProfile !== undefined ? (
          <button
            type="button"
            className="provider-btn-danger"
            data-testid="provider-delete-btn"
            disabled={controlsDisabled}
            onClick={() => void handleDeleteEditingProfile()}
          >
            {resetting ? '删除中…' : '删除此服务商'}
          </button>
        ) : (
          settings?.source === 'file' &&
          savedProfiles.length === 0 && (
            <button
              type="button"
              className="provider-btn-danger"
              data-testid="provider-reset-btn"
              disabled={controlsDisabled}
              onClick={() => void handleReset()}
            >
              {resetting ? '清除中…' : '清除配置'}
            </button>
          )
        )}
        <div className="provider-actions-right">
          <button
            type="button"
            className="provider-btn-secondary"
            data-testid="provider-test-btn"
            disabled={!canSubmit}
            onClick={() => void handleTest()}
          >
            {testing ? '测试中…' : '测试连接'}
          </button>
          {editingProfile !== undefined && !isEditingActiveProfile && (
            <button
              type="button"
              className="provider-btn-secondary"
              data-testid="provider-activate-btn"
              disabled={controlsDisabled}
              onClick={() => void handleActivateEditingProfile()}
            >
              设为当前使用
            </button>
          )}
          <button
            type="submit"
            className="provider-btn-primary"
            data-testid="provider-save-btn"
            disabled={!canSubmit}
          >
            {saving ? '保存中…' : '保存并启用'}
          </button>
        </div>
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
          role="status"
          data-testid="provider-status-message"
        >
          {statusMessage.text}
        </div>
      )}
    </form>
  )
}

function BaseUrlHint({
  value,
  disabled,
  onCorrect,
}: {
  readonly value: string
  readonly disabled: boolean
  readonly onCorrect: (next: string) => void
}) {
  const diagnosis = diagnoseBaseUrl(value)
  if (diagnosis === null) return null
  const corrected = diagnosis.corrected
  return (
    <div className="provider-url-diagnosis" role="status" data-testid="provider-base-url-diagnosis">
      <span>{diagnosis.message}</span>
      {corrected !== undefined && (
        <button
          type="button"
          className="provider-url-correct"
          data-testid="provider-base-url-correct"
          disabled={disabled}
          onClick={() => onCorrect(corrected)}
        >
          一键纠正
        </button>
      )}
    </div>
  )
}

/** 每个档案版本独立管理请求。保存后重新挂载，旧响应无法覆盖新配置。 */
function ProfilePing({ profile, disabled }: { profile: ProviderProfileView; disabled: boolean }) {
  const [testing, setTesting] = useState(false)
  const [ping, setPing] = useState<{ ok: boolean; text: string } | null>(null)
  const test = async () => {
    setTesting(true)
    setPing(null)
    try {
      const result = await testProviderConnection({
        profileId: profile.id,
        activePreset: profile.preset,
        protocol: profile.protocol,
        baseURL: profile.baseURL,
        model: profile.model,
      })
      setPing({ ok: result.ok, text: result.ok ? `${result.latencyMs} ms` : result.message })
    } catch (error) {
      setPing({ ok: false, text: error instanceof Error ? error.message : '连通性检测失败' })
    } finally {
      setTesting(false)
    }
  }
  return (
    <>
      <button
        type="button"
        className="provider-ping-btn"
        data-testid={`saved-provider-ping-${profile.id}`}
        aria-label={`测速：${profile.name}（${profile.model}）`}
        disabled={disabled || testing}
        onClick={() => void test()}
      >
        {testing ? '测速中…' : '测速'}
      </button>
      <span role="status" aria-live="polite" aria-label={`${profile.name} 测速结果`}>
        {ping !== null && (
          <span
            className={`provider-ping-badge${ping.ok ? ' is-ok' : ' is-error'}`}
            data-testid={`saved-provider-ping-result-${profile.id}`}
          >
            {ping.text}
          </span>
        )}
      </span>
    </>
  )
}

/** text 保留用户粘贴的空白；提交时沿用浏览器原有的 URL 合法性约束。 */
function validateAddressField(field: HTMLInputElement | null) {
  if (!field) return
  const url = document.createElement('input')
  url.type = 'url'
  url.value = field.value
  field.setCustomValidity(url.validationMessage)
}
