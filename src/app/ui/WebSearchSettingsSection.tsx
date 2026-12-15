/**
 * 联网搜索服务配置面板：
 * 支持自动免密钥回退（Exa 免费检索 / 百度 / 搜狗 / DuckDuckGo / Bing）、SearXNG 自建实例及 Tavily / Brave Search / Exa / DeepSeek / Anthropic，
 * 免密钥引擎开箱即用，带密钥引擎支持脱敏保存与连通测试。
 */

import { useState, type FormEvent } from 'react'
import { Switch } from '@components/ui/switch'
import {
  WEB_SEARCH_PROVIDERS,
  isLikelyMagpieProvider,
  normalizeMagpieGatewayBaseURL,
  saveWebSearchSettings,
  testWebSearchConnection,
  type ProviderSettingsView,
  type WebSearchEngine,
  type WebSearchProviderMeta,
  type WebSearchTestResult,
} from '../providerSettings'

export interface WebSearchSettingsSectionProps {
  readonly settings: ProviderSettingsView | null
  readonly loading?: boolean
  readonly onSaved: (next: ProviderSettingsView) => void
}

interface WebSearchFormDraft {
  readonly enabled: boolean
  readonly engine: WebSearchEngine
  readonly baseURL: string
  readonly model: string
}

function findSearchProvider(engine: WebSearchEngine): WebSearchProviderMeta {
  return WEB_SEARCH_PROVIDERS.find((item) => item.id === engine) ?? WEB_SEARCH_PROVIDERS[0]!
}

function safeOriginOf(url: string): string | null {
  try {
    return new URL(url.trim()).origin
  } catch {
    return null
  }
}

function buildDefaultDraft(settings: ProviderSettingsView | null): WebSearchFormDraft {
  const ws = settings?.webSearch
  const engine: WebSearchEngine = ws?.engine ?? 'auto'
  const meta = findSearchProvider(engine)
  return {
    enabled: ws?.enabled ?? true,
    engine,
    baseURL: ws?.baseURL ?? meta.defaultBaseURL,
    model: ws?.model ?? meta.defaultModel,
  }
}

export function WebSearchSettingsSection({
  settings,
  loading = false,
  onSaved,
}: WebSearchSettingsSectionProps) {
  const savedSearch = settings?.webSearch
  const baseValues = buildDefaultDraft(settings)

  const [draft, setDraft] = useState<WebSearchFormDraft | null>(null)
  const form = draft ?? baseValues
  const { enabled, engine, baseURL, model } = form

  const [apiKeyDraft, setApiKeyDraft] = useState('')
  const [showKey, setShowKey] = useState(false)
  const [testing, setTesting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [testResult, setTestResult] = useState<WebSearchTestResult | null>(null)
  const [statusMessage, setStatusMessage] = useState<{
    readonly kind: 'ok' | 'error'
    readonly text: string
  } | null>(null)

  const selectedMeta = findSearchProvider(engine)
  const busy = testing || saving || clearing
  const controlsDisabled = busy || (loading && settings === null)

  const effectiveBaseURL = baseURL.trim() !== '' ? baseURL.trim() : selectedMeta.defaultBaseURL
  const isBaseUrlCustomized =
    baseURL.trim() !== '' && baseURL.trim() !== selectedMeta.defaultBaseURL

  const canReuseSavedKey =
    savedSearch !== undefined &&
    savedSearch.hasApiKey &&
    savedSearch.engine === engine &&
    safeOriginOf(effectiveBaseURL) !== null &&
    safeOriginOf(effectiveBaseURL) === safeOriginOf(savedSearch.baseURL)

  const savedKeyMask = savedSearch?.apiKeyMasked ?? ''
  const activeEngineLabel =
    savedSearch !== undefined ? findSearchProvider(savedSearch.engine).label : selectedMeta.label

  const sourceHint =
    savedSearch === undefined || savedSearch.source === 'builtin'
      ? '内置自动回退（未填密钥时自动使用 Exa 免费检索 / 百度 / 搜狗 / DuckDuckGo / Bing）'
      : savedSearch.source === 'none'
        ? '尚未开启，启用后 Agent 可联网检索最新资料'
        : savedSearch.source === 'file'
          ? savedSearch.hasApiKey
            ? `本地已保存密钥 ${savedSearch.apiKeyMasked}`
            : savedSearch.enabled
              ? `本地已保存（${activeEngineLabel}，免密钥模式）`
              : '已保存在本地配置（当前已关闭）'
          : savedSearch.source === 'provider'
            ? `当前复用模型服务商（${activeEngineLabel}）密钥`
            : `来自服务端环境变量（${activeEngineLabel}）`

  const showApiKeyField =
    selectedMeta.requiresApiKey ||
    engine === 'searxng' ||
    engine === 'exa-mcp' ||
    engine === 'magpie'

  const updateDraft = (patch: Partial<WebSearchFormDraft>) => {
    setDraft((prev) => ({ ...(prev ?? baseValues), ...patch }))
  }

  const handleSelectEngine = (meta: WebSearchProviderMeta) => {
    let nextBaseURL = meta.defaultBaseURL
    if (meta.id === 'magpie' && settings !== null && isLikelyMagpieProvider(settings.baseURL)) {
      nextBaseURL = normalizeMagpieGatewayBaseURL(settings.baseURL)
    }
    updateDraft({
      engine: meta.id,
      baseURL: nextBaseURL,
      model: meta.defaultModel,
    })
    setTestResult(null)
    setStatusMessage(null)
  }

  const handleTest = async () => {
    setTesting(true)
    setStatusMessage(null)
    setTestResult(null)
    try {
      const result = await testWebSearchConnection({
        engine,
        ...(apiKeyDraft.trim() !== '' ? { apiKey: apiKeyDraft.trim() } : {}),
        ...(selectedMeta.supportsBaseURL && isBaseUrlCustomized ? { baseURL: baseURL.trim() } : {}),
        ...(selectedMeta.requiresModel && model.trim() !== '' ? { model: model.trim() } : {}),
      })
      setTestResult(result)
    } catch (error) {
      setTestResult({
        ok: false,
        latencyMs: 0,
        engine,
        message: error instanceof Error ? error.message : '联网搜索测试失败',
      })
    } finally {
      setTesting(false)
    }
  }

  const handleSave = async () => {
    const willEnable = enabled
    if (
      selectedMeta.requiresApiKey &&
      willEnable &&
      apiKeyDraft.trim() === '' &&
      !canReuseSavedKey
    ) {
      setStatusMessage({
        kind: 'error',
        text: '请填写该搜索引擎的 API Key 后再保存启用',
      })
      return
    }
    setSaving(true)
    setStatusMessage(null)
    try {
      const updated = await saveWebSearchSettings({
        enabled: willEnable,
        engine,
        ...(apiKeyDraft.trim() !== '' ? { apiKey: apiKeyDraft.trim() } : {}),
        baseURL: selectedMeta.supportsBaseURL && isBaseUrlCustomized ? baseURL.trim() : '',
        ...(selectedMeta.requiresModel ? { model: model.trim() } : { model: '' }),
      })
      setDraft(null)
      setApiKeyDraft('')
      setShowKey(false)
      setStatusMessage({
        kind: 'ok',
        text: willEnable
          ? `已保存并启用联网搜索：${selectedMeta.label}`
          : `已保存搜索设置（当前已关闭）`,
      })
      onSaved(updated)
    } catch (error) {
      setStatusMessage({
        kind: 'error',
        text: error instanceof Error ? error.message : '保存搜索设置失败',
      })
    } finally {
      setSaving(false)
    }
  }

  const handleClearKey = async () => {
    setClearing(true)
    setStatusMessage(null)
    setTestResult(null)
    try {
      const updated = await saveWebSearchSettings({
        enabled: false,
        engine,
        clearApiKey: true,
      })
      setDraft(null)
      setApiKeyDraft('')
      setShowKey(false)
      setStatusMessage({ kind: 'ok', text: '已清除本地保存的搜索密钥' })
      onSaved(updated)
    } catch (error) {
      setStatusMessage({
        kind: 'error',
        text: error instanceof Error ? error.message : '清除搜索密钥失败',
      })
    } finally {
      setClearing(false)
    }
  }

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!controlsDisabled) {
      void handleSave()
    }
  }

  return (
    <form
      className="provider-config-card websearch-config-card"
      data-testid="websearch-config-card"
      onSubmit={handleSubmit}
    >
      <div className="provider-config-head">
        <div>
          <strong>联网搜索</strong>
          <span className="provider-config-source" data-testid="websearch-config-source">
            {sourceHint}
          </span>
        </div>
        <div className="websearch-head-actions">
          <span
            className={`provider-status-pill${savedSearch?.configured ? ' is-ready' : ' is-muted'}`}
            data-testid="websearch-status-pill"
          >
            {savedSearch?.configured ? `已启用 · ${activeEngineLabel}` : '未配置'}
          </span>
          <Switch
            unstyled
            className="settings-switch"
            aria-label="启用联网搜索"
            data-testid="websearch-enabled-switch"
            checked={enabled}
            disabled={controlsDisabled}
            onCheckedChange={(checked) => {
              updateDraft({ enabled: checked })
              setStatusMessage(null)
            }}
          />
        </div>
      </div>

      <div className="provider-preset-grid" role="radiogroup" aria-label="搜索引擎">
        {WEB_SEARCH_PROVIDERS.map((meta) => {
          const isConfiguredEngine = savedSearch?.configured && savedSearch.engine === meta.id
          return (
            <button
              key={meta.id}
              type="button"
              role="radio"
              aria-checked={engine === meta.id}
              data-testid={`websearch-engine-${meta.id}`}
              className={`provider-preset-chip${engine === meta.id ? ' active' : ''}${isConfiguredEngine ? ' is-configured' : ''}`}
              disabled={controlsDisabled}
              onClick={() => handleSelectEngine(meta)}
            >
              {isConfiguredEngine && (
                <span className="provider-configured-dot" aria-hidden="true" title="当前已启用" />
              )}
              <span>{meta.label}</span>
            </button>
          )
        })}
      </div>
      <p className="provider-preset-hint">{selectedMeta.hint}</p>

      {engine === 'auto' ? (
        <div className="websearch-auto-note" data-testid="websearch-auto-note">
          无需填写任何 API Key 即可使用联网搜索：优先复用已配置的搜索密钥或已开启复用的 Magpie
          网关，未配置或接口失败时按 Exa 公开 MCP、百度、搜狗、DuckDuckGo 与 Bing
          顺序自动回退，并自动过滤反爬无关页面。
        </div>
      ) : (
        <div className={showApiKeyField ? 'provider-form-grid' : undefined}>
          {showApiKeyField && (
            <div className="settings-field-block">
              <label className="settings-field-label" htmlFor="websearch-api-key">
                {selectedMeta.requiresApiKey ? 'API Key' : 'API Key（可选）'}
                {canReuseSavedKey && savedKeyMask !== '' && (
                  <span className="provider-key-saved-tag">已保存 {savedKeyMask}</span>
                )}
              </label>
              <div className="provider-key-row">
                <input
                  id="websearch-api-key"
                  type={showKey ? 'text' : 'password'}
                  className="settings-text-input"
                  data-testid="websearch-api-key-input"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={
                    canReuseSavedKey
                      ? '留空沿用已保存密钥，输入新密钥可替换'
                      : selectedMeta.placeholderKey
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
                  aria-label={showKey ? '隐藏搜索 API Key' : '显示搜索 API Key'}
                  disabled={controlsDisabled}
                  onClick={() => setShowKey((prev) => !prev)}
                >
                  {showKey ? '隐藏' : '显示'}
                </button>
              </div>
            </div>
          )}

          {selectedMeta.supportsBaseURL && (
            <div className="settings-field-block">
              <div className="provider-baseurl-head">
                <label className="settings-field-label" htmlFor="websearch-base-url">
                  {engine === 'searxng'
                    ? '实例地址'
                    : engine === 'magpie'
                      ? '网关地址'
                      : '接口地址（可选）'}
                </label>
                {isBaseUrlCustomized && (
                  <button
                    type="button"
                    className="provider-reset-url-btn"
                    disabled={controlsDisabled}
                    onClick={() => {
                      updateDraft({ baseURL: selectedMeta.defaultBaseURL })
                      setTestResult(null)
                    }}
                  >
                    恢复默认
                  </button>
                )}
              </div>
              <input
                id="websearch-base-url"
                type="url"
                className="settings-text-input"
                data-testid="websearch-base-url-input"
                placeholder={selectedMeta.defaultBaseURL}
                value={baseURL}
                disabled={controlsDisabled}
                onChange={(event) => {
                  updateDraft({ baseURL: event.target.value })
                  setTestResult(null)
                }}
              />
            </div>
          )}
        </div>
      )}

      {selectedMeta.requiresModel && (
        <div className="settings-field-block">
          <label className="settings-field-label" htmlFor="websearch-model">
            搜索模型（可选）
          </label>
          <input
            id="websearch-model"
            type="text"
            className="settings-text-input"
            data-testid="websearch-model-input"
            placeholder={selectedMeta.defaultModel}
            value={model}
            disabled={controlsDisabled}
            onChange={(event) => {
              updateDraft({ model: event.target.value })
              setTestResult(null)
            }}
          />
        </div>
      )}

      <div className="provider-actions-row">
        {savedSearch?.source === 'file' && savedSearch.hasApiKey && (
          <button
            type="button"
            className="provider-btn-danger"
            data-testid="websearch-clear-btn"
            disabled={controlsDisabled}
            onClick={() => void handleClearKey()}
          >
            {clearing ? '清除中…' : '清除密钥'}
          </button>
        )}
        <div className="provider-actions-right">
          <button
            type="button"
            className="provider-btn-secondary"
            data-testid="websearch-test-btn"
            disabled={controlsDisabled}
            onClick={() => void handleTest()}
          >
            {testing ? '测试中…' : '测试搜索'}
          </button>
          <button
            type="submit"
            className="provider-btn-primary"
            data-testid="websearch-save-btn"
            disabled={controlsDisabled}
          >
            {saving ? '保存中…' : '保存设置'}
          </button>
        </div>
      </div>

      {testResult !== null && (
        <div
          className={`provider-feedback ${testResult.ok ? 'is-ok' : 'is-error'}`}
          role="status"
          data-testid="websearch-test-result"
        >
          {testResult.message}
        </div>
      )}

      {statusMessage !== null && (
        <div
          className={`provider-feedback ${statusMessage.kind === 'ok' ? 'is-ok' : 'is-error'}`}
          role="status"
          data-testid="websearch-status-message"
        >
          {statusMessage.text}
        </div>
      )}
    </form>
  )
}
