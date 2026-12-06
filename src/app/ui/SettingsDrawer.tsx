/**
 * 设置抽屉(issue #57 + 工作台升级):右侧滑出,不离开当前画布。
 *
 * 兼容约束:「环境光效」复选框保持为抽屉内首个 `input.settings-switch`,
 * 确保既有设置抽屉测试用例精准匹配。
 */

import { useEffect, useRef } from 'react'
import type { ModeOption } from '../../agent/panel'
import type { ThinkingEffort } from '../../agent/runtime'
import type { WorkbenchTheme } from '../modelConfigPreference'
import type { ProviderSettingsView } from '../providerSettings'
import type { ThemePresetId } from '../themePresets'
import { describeModeShort } from '../modeLabel'
import { CloseIcon, MonitorIcon, MoonIcon, SparklesIcon, SunIcon } from './icons'
import { ProviderSettingsSection } from './ProviderSettingsSection'
import { ThemePresetGrid } from './ThemePickerPopover'

export interface SettingsDrawerProps {
  readonly open: boolean
  readonly onClose: () => void
  readonly modeOptions: readonly ModeOption[]
  readonly activeMode: string
  readonly onModeChange: (value: string) => void
  readonly modeLabel: string
  readonly runtimeLabel: string
  readonly runtimeModel?: string
  readonly providerSettings?: ProviderSettingsView | null
  readonly providerSettingsLoading?: boolean
  readonly onProviderSettingsSaved?: (next: ProviderSettingsView) => void
  readonly ambientEnabled: boolean
  readonly onAmbientToggle: (enabled: boolean) => void
  readonly workspaceDark?: boolean
  readonly onWorkspaceDarkToggle?: (dark: boolean) => void
  readonly attributionEnabled?: boolean
  readonly onAttributionToggle?: (enabled: boolean) => void
  readonly collabEnabled?: boolean
  readonly onCollabToggle?: (enabled: boolean) => void
  readonly collabStatusText?: string
  readonly theme?: WorkbenchTheme
  readonly onThemeChange?: (theme: WorkbenchTheme) => void
  readonly activePresetId?: ThemePresetId
  readonly onSelectPreset?: (id: ThemePresetId) => void
  readonly onOpenShowcase?: () => void
  readonly thinkingEffort?: ThinkingEffort
  readonly onThinkingEffortChange?: (effort: ThinkingEffort) => void
  readonly customModel?: string
  readonly onCustomModelChange?: (model: string) => void
  readonly dryRunPreview?: boolean
  readonly onDryRunPreviewToggle?: (enabled: boolean) => void
  readonly userName?: string
  readonly onUserNameChange?: (name: string) => void
  readonly onClearAllCanvas: () => void
  readonly canvasCount: number
  /**
   * 打开后要定位到的区域(issue #165):`provider` 表示滚动到供应商配置并把键盘焦点移到 API Key 输入框。
   * 缺省时只把焦点放到抽屉面板本身。
   */
  readonly locate?: 'provider'
}

const EFFORT_OPTIONS: readonly {
  readonly value: ThinkingEffort
  readonly label: string
  readonly desc: string
}[] = [
  { value: 'off', label: '关闭', desc: '直接输出与调用工具' },
  { value: 'low', label: '轻量', desc: '简短规划，响应迅速' },
  { value: 'medium', label: '标准', desc: '兼顾结构推理与速度' },
  { value: 'high', label: '深度', desc: '复杂图表与拓扑深度推演' },
]

export function SettingsDrawer({
  open,
  onClose,
  modeOptions,
  activeMode,
  onModeChange,
  modeLabel,
  runtimeLabel,
  runtimeModel,
  providerSettings = null,
  providerSettingsLoading = false,
  onProviderSettingsSaved,
  ambientEnabled,
  onAmbientToggle,
  attributionEnabled = false,
  onAttributionToggle,
  collabEnabled = false,
  onCollabToggle,
  collabStatusText,
  theme = 'system',
  onThemeChange,
  activePresetId,
  onSelectPreset,
  onOpenShowcase,
  thinkingEffort = 'off',
  onThinkingEffortChange,
  customModel = '',
  onCustomModelChange,
  dryRunPreview = false,
  onDryRunPreviewToggle,
  userName = '本地创作者',
  onUserNameChange,
  onClearAllCanvas,
  canvasCount,
  locate,
}: SettingsDrawerProps) {
  const panelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    panelRef.current?.focus()
    if (locate === 'provider') {
      // 从错误气泡「打开设置」进来:滚动到供应商配置卡片,并把键盘焦点直接放到 API Key 输入框
      const scope: ParentNode = panelRef.current ?? document
      const card = scope.querySelector<HTMLElement>('[data-testid="provider-config-card"]')
      if (card !== null && typeof card.scrollIntoView === 'function') {
        card.scrollIntoView({ block: 'start' })
      }
      scope.querySelector<HTMLElement>('[data-testid="provider-api-key-input"]')?.focus()
    }
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose, locate])

  if (!open) return null

  const hasRealProvider = modeOptions.length > 1

  return (
    <>
      <div className="settings-scrim" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        className="settings-drawer"
        role="dialog"
        aria-modal="true"
        aria-label="设置"
        tabIndex={-1}
        data-testid="settings-drawer"
      >
        <header className="settings-head">
          <div>
            <strong>设置</strong>
            <span>工作台选项与推理配置</span>
          </div>
          <button type="button" className="settings-close" aria-label="关闭设置" onClick={onClose}>
            <CloseIcon size={16} />
          </button>
        </header>

        <div className="settings-body">
          <section className="settings-section">
            <div className="settings-label">模型与供应商</div>
            <p className="settings-hint">
              当前：<strong>{modeLabel}</strong>
            </p>
            {hasRealProvider ? (
              <div className="settings-mode-list" role="radiogroup" aria-label="Agent 模式">
                {modeOptions.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={option.value === activeMode}
                    className={`settings-mode${option.value === activeMode ? ' active' : ''}`}
                    onClick={() => onModeChange(option.value)}
                  >
                    <span className="settings-mode-orb" aria-hidden="true">
                      <SparklesIcon size={13} />
                    </span>
                    <span className="settings-mode-text">
                      <strong>{option.label}</strong>
                      <span>
                        {option.value === 'mock'
                          ? '离线脚本，不消耗额度'
                          : '真实模型，按 token 计费'}
                      </span>
                    </span>
                    <span className="settings-mode-check" aria-hidden="true">
                      {option.value === activeMode ? '✓' : ''}
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="settings-empty">
                未检测到真实 provider。可在下方直接选择供应商并填写 API
                Key，保存后即刻生效，无需编辑 <code>.env</code> 或重启服务。
              </p>
            )}

            {onProviderSettingsSaved !== undefined && (
              <ProviderSettingsSection
                settings={providerSettings}
                loading={providerSettingsLoading}
                onSaved={onProviderSettingsSaved}
              />
            )}

            {onCustomModelChange !== undefined && (
              <div className="settings-field-block" style={{ marginTop: 12 }}>
                <label className="settings-field-label" htmlFor="settings-custom-model">
                  自定义模型覆盖（可选）
                </label>
                <input
                  id="settings-custom-model"
                  type="text"
                  className="settings-text-input"
                  placeholder="留空则沿用默认模型"
                  value={customModel}
                  onChange={(event) => onCustomModelChange(event.target.value)}
                />
              </div>
            )}

            {onThinkingEffortChange !== undefined && (
              <div className="settings-field-block" style={{ marginTop: 12 }}>
                <span className="settings-field-label">模型思考强度</span>
                <div className="settings-effort-grid" role="radiogroup" aria-label="思考强度设置">
                  {EFFORT_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={thinkingEffort === opt.value}
                      className={`settings-effort-card${thinkingEffort === opt.value ? ' active' : ''}`}
                      onClick={() => onThinkingEffortChange(opt.value)}
                    >
                      <strong>{opt.label}</strong>
                      <span>{opt.desc}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <p className="settings-note">密钥只存在于服务端代理，浏览器永远不会读取到。</p>
          </section>

          <section className="settings-section">
            <div className="settings-label">外观与画布</div>

            {onThemeChange !== undefined && (
              <div className="settings-theme-row" role="radiogroup" aria-label="外观主题">
                <button
                  type="button"
                  role="radio"
                  aria-checked={theme === 'light'}
                  data-testid="settings-theme-light"
                  className={`settings-theme-btn${theme === 'light' ? ' active' : ''}`}
                  onClick={() => onThemeChange('light')}
                >
                  <SunIcon size={14} />
                  <span>浅色</span>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={theme === 'dark'}
                  data-testid="settings-theme-dark"
                  className={`settings-theme-btn${theme === 'dark' ? ' active' : ''}`}
                  onClick={() => onThemeChange('dark')}
                >
                  <MoonIcon size={14} />
                  <span>深色</span>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={theme === 'system'}
                  data-testid="settings-theme-system"
                  className={`settings-theme-btn${theme === 'system' ? ' active' : ''}`}
                  onClick={() => onThemeChange('system')}
                >
                  <MonitorIcon size={14} />
                  <span>跟随系统</span>
                </button>
              </div>
            )}

            {onSelectPreset !== undefined && activePresetId !== undefined && (
              <div className="settings-field-block" style={{ marginTop: 12 }}>
                <div className="settings-preset-head">
                  <span className="settings-field-label">主题风格预设（8 套耐看主题）</span>
                  {onOpenShowcase !== undefined && (
                    <button
                      type="button"
                      className="settings-showcase-btn"
                      data-testid="settings-open-showcase-btn"
                      onClick={() => {
                        onClose()
                        onOpenShowcase()
                      }}
                    >
                      炫彩展示页 →
                    </button>
                  )}
                </div>
                <ThemePresetGrid activePresetId={activePresetId} onSelectPreset={onSelectPreset} />
              </div>
            )}

            {/* 保持为抽屉内第一个 input.settings-switch,兼容既有用例 */}
            <label className="settings-toggle" style={{ marginTop: 10 }}>
              <span className="settings-toggle-text">
                <strong>环境光效</strong>
                <span>作用于炫彩展示页的极光流光漂移，关闭后保持静止</span>
              </span>
              <input
                type="checkbox"
                className="settings-switch"
                checked={ambientEnabled}
                onChange={(event) => onAmbientToggle(event.target.checked)}
              />
            </label>
            {onAttributionToggle !== undefined && (
              <label className="settings-toggle" style={{ marginTop: 10 }}>
                <span className="settings-toggle-text">
                  <strong>元素归因着色</strong>
                  <span>在画布元素上区分显示本地用户、AI Agent 与远程协作者</span>
                </span>
                <input
                  type="checkbox"
                  className="settings-switch"
                  data-testid="settings-attribution-switch"
                  checked={attributionEnabled}
                  onChange={(event) => onAttributionToggle(event.target.checked)}
                />
              </label>
            )}
            {onDryRunPreviewToggle !== undefined && (
              <label className="settings-toggle" style={{ marginTop: 10 }}>
                <span className="settings-toggle-text">
                  <strong>AI 改写前预览确认</strong>
                  <span>开启后，AI 修改画布前会先在画布预览计划并等待手动确认</span>
                </span>
                <input
                  type="checkbox"
                  className="settings-switch"
                  data-testid="settings-dryrun-switch"
                  checked={dryRunPreview}
                  onChange={(event) => onDryRunPreviewToggle(event.target.checked)}
                />
              </label>
            )}
          </section>

          <section className="settings-section">
            <div className="settings-label">身份与协同</div>
            {onUserNameChange !== undefined && (
              <div className="settings-field-block" style={{ marginBottom: 10 }}>
                <label className="settings-field-label" htmlFor="settings-user-name">
                  本地创作者显示名称
                </label>
                <input
                  id="settings-user-name"
                  type="text"
                  className="settings-text-input"
                  value={userName}
                  onChange={(event) => onUserNameChange(event.target.value)}
                />
              </div>
            )}
            {onCollabToggle !== undefined && (
              <label className="settings-toggle">
                <span className="settings-toggle-text">
                  <strong>多人实时协同</strong>
                  <span>
                    {collabStatusText ?? '开启后通过轻量 WebSocket 房间同步事务，异常自动降级单机'}
                  </span>
                </span>
                <input
                  type="checkbox"
                  className="settings-switch"
                  data-testid="settings-collab-switch"
                  checked={collabEnabled}
                  onChange={(event) => onCollabToggle(event.target.checked)}
                />
              </label>
            )}
          </section>

          <section className="settings-section">
            <div className="settings-label">数据</div>
            <p className="settings-hint">
              本机共 <strong>{canvasCount}</strong> 张画布，画布与对话记录都保存在浏览器本地。
            </p>
            <button type="button" className="settings-danger" onClick={onClearAllCanvas}>
              清空所有画布与对话记录
            </button>
            <p className="settings-note">该操作不可撤销。</p>
          </section>
        </div>

        <footer className="settings-foot">
          <span>Canvas AI · Studio</span>
          <span>{describeModeShort(runtimeLabel, runtimeModel)}</span>
        </footer>
      </div>
    </>
  )
}
