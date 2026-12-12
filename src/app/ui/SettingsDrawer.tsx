/**
 * 独立居中设置页（参考桌面应用与主流 Agent 设置架构）：
 * 左侧分类子页导航 + 右侧独立配置面板，不遮挡工作台结构且支持快速在各子页间切换。
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ModeOption } from '../../agent/panel'
import { THINKING_EFFORT_OPTIONS, type ThinkingEffort } from '../../agent/runtime'
import { canReceiveFocus } from '../../canvas/interactions/modalGuard'
import type { WorkbenchTheme } from '../modelConfigPreference'
import type { ProviderSettingsView } from '../providerSettings'
import type { ThemePresetId } from '../themePresets'
import { describeModeShort } from '../modeLabel'
import {
  CloseIcon,
  FolderIcon,
  MonitorIcon,
  MoonIcon,
  PaletteIcon,
  ShareIcon,
  SlidersIcon,
  SparklesIcon,
  SunIcon,
} from './icons'
import { ProviderSettingsSection } from './ProviderSettingsSection'
import { ThemePresetGrid } from './ThemePickerPopover'

export type SettingsTabId = 'models' | 'appearance' | 'behavior' | 'collab' | 'data'

interface SettingsTabMeta {
  readonly id: SettingsTabId
  readonly label: string
  readonly title: string
  readonly subtitle: string
  readonly icon: typeof SparklesIcon
}

const SETTINGS_TABS: readonly SettingsTabMeta[] = [
  {
    id: 'models',
    label: '模型与供应商',
    title: '模型与供应商',
    subtitle: '连接大模型服务、切换运行模式并调节思考强度',
    icon: SparklesIcon,
  },
  {
    id: 'appearance',
    label: '外观与主题',
    title: '外观与主题',
    subtitle: '设置明暗外观与 8 套主题预设',
    icon: PaletteIcon,
  },
  {
    id: 'behavior',
    label: '画布与 AI',
    title: '画布与 AI',
    subtitle: '控制 AI 改写前预览确认与元素归因着色',
    icon: SlidersIcon,
  },
  {
    id: 'collab',
    label: '身份与协同',
    title: '身份与协同',
    subtitle: '配置创作者显示名称与多人实时协同房间',
    icon: ShareIcon,
  },
  {
    id: 'data',
    label: '数据与存储',
    title: '数据与存储',
    subtitle: '查看本地存储概况或重置全部画布数据',
    icon: FolderIcon,
  },
]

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
  readonly thinkingEffort?: ThinkingEffort
  readonly onThinkingEffortChange?: (effort: ThinkingEffort) => void
  readonly customModel?: string
  readonly onCustomModelChange?: (model: string) => void
  readonly extraModelsByProvider?: Readonly<Record<string, readonly string[]>>
  readonly onExtraModelsChange?: (scopeKey: string, models: readonly string[]) => void
  readonly dryRunPreview?: boolean
  readonly onDryRunPreviewToggle?: (enabled: boolean) => void
  readonly userName?: string
  readonly onUserNameChange?: (name: string) => void
  readonly onClearAllCanvas: () => void
  readonly canvasCount: number
  /**
   * 打开后要定位到的区域(issue #165):`provider` 表示停留在「模型与供应商」子页，
   * 滚动到供应商配置并把键盘焦点移到 API Key 输入框。
   */
  readonly locate?: 'provider'
}

export function SettingsDrawer(props: SettingsDrawerProps) {
  if (!props.open) return null
  return <SettingsModalContent {...props} />
}

function SettingsModalContent({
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
  extraModelsByProvider,
  onExtraModelsChange,
  attributionEnabled = false,
  onAttributionToggle,
  collabEnabled = false,
  onCollabToggle,
  collabStatusText,
  theme = 'system',
  onThemeChange,
  activePresetId,
  onSelectPreset,
  thinkingEffort = 'none',
  onThinkingEffortChange,
  dryRunPreview = false,
  onDryRunPreviewToggle,
  userName = '本地创作者',
  onUserNameChange,
  onClearAllCanvas,
  canvasCount,
  locate,
}: SettingsDrawerProps) {
  const [activeTab, setActiveTab] = useState<SettingsTabId>('models')
  const panelRef = useRef<HTMLDivElement>(null)
  const latestOnCloseRef = useRef(onClose)

  useLayoutEffect(() => {
    latestOnCloseRef.current = onClose
  })

  useEffect(() => {
    const previouslyFocused = document.activeElement
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        latestOnCloseRef.current()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    panelRef.current?.focus()
    if (locate === 'provider') {
      const scope: ParentNode = panelRef.current ?? document
      const card = scope.querySelector<HTMLElement>('[data-testid="provider-config-card"]')
      if (card !== null && typeof card.scrollIntoView === 'function') {
        card.scrollIntoView({ block: 'start' })
      }
      scope.querySelector<HTMLElement>('[data-testid="provider-api-key-input"]')?.focus()
    }
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      if (canReceiveFocus(previouslyFocused)) {
        previouslyFocused.focus({ preventScroll: true })
      }
    }
  }, [locate])

  const hasRealProvider = modeOptions.length > 1
  const currentTab = SETTINGS_TABS.find((tab) => tab.id === activeTab) ?? SETTINGS_TABS[0]!

  return (
    <>
      <div className="settings-scrim" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        className="settings-drawer settings-modal"
        role="dialog"
        aria-modal="true"
        aria-label="设置"
        tabIndex={-1}
        data-testid="settings-drawer"
      >
        <aside className="settings-sidebar" aria-label="设置分类导航">
          <div className="settings-sidebar-head">
            <strong>设置</strong>
            <span>工作台与模型配置</span>
          </div>

          <nav
            className="settings-nav"
            role="tablist"
            aria-label="设置分类"
            aria-orientation="vertical"
          >
            {SETTINGS_TABS.map((tab) => {
              const Icon = tab.icon
              const selected = activeTab === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls={`settings-panel-${tab.id}`}
                  id={`settings-tab-${tab.id}`}
                  data-testid={`settings-nav-${tab.id}`}
                  className={`settings-nav-item${selected ? ' active' : ''}`}
                  onClick={() => setActiveTab(tab.id)}
                >
                  <Icon size={15} />
                  <span>{tab.label}</span>
                </button>
              )
            })}
          </nav>

          <footer className="settings-foot">
            <span className="settings-foot-brand">Canvas AI · Studio</span>
            <span
              className="settings-foot-mode"
              title={describeModeShort(runtimeLabel, runtimeModel)}
            >
              {describeModeShort(runtimeLabel, runtimeModel)}
            </span>
          </footer>
        </aside>

        <div className="settings-main">
          <header className="settings-head">
            <div>
              <strong>{currentTab.title}</strong>
              <span>{currentTab.subtitle}</span>
            </div>
            <button
              type="button"
              className="settings-close"
              aria-label="关闭设置"
              onClick={onClose}
            >
              <CloseIcon size={16} />
            </button>
          </header>

          <div
            className="settings-body"
            role="tabpanel"
            id={`settings-panel-${currentTab.id}`}
            aria-labelledby={`settings-tab-${currentTab.id}`}
            data-testid={`settings-page-${currentTab.id}`}
          >
            {activeTab === 'models' && (
              <>
                <section className="settings-section">
                  <div className="settings-label">运行模式</div>
                  <p className="settings-hint">
                    当前生效：<strong>{modeLabel}</strong>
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
                                ? '离线脚本演示，不消耗模型额度'
                                : '真实大模型服务，按 token 计费'}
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
                      尚未连接大模型服务。可在下方直接选择供应商并填写 API
                      Key，保存后即刻生效，无需编辑 <code>.env</code> 或重启服务。
                    </p>
                  )}
                </section>

                {onProviderSettingsSaved !== undefined && (
                  <section className="settings-section">
                    <div className="settings-label">供应商与密钥</div>
                    <ProviderSettingsSection
                      settings={providerSettings}
                      loading={providerSettingsLoading}
                      onSaved={onProviderSettingsSaved}
                      extraModelsByProvider={extraModelsByProvider}
                      onExtraModelsChange={onExtraModelsChange}
                    />
                    <p className="settings-note">
                      密钥仅保存在本地服务端代理，浏览器不会读取明文密钥。
                    </p>
                  </section>
                )}

                {onThinkingEffortChange !== undefined && (
                  <section className="settings-section">
                    <div className="settings-label">思考强度</div>
                    <p className="settings-hint">
                      按标准 OpenAI 推理强度调节模型思考深度（对应 <code>none</code> /{' '}
                      <code>low</code> / <code>high</code> / <code>max</code>）。
                    </p>
                    <div
                      className="settings-effort-grid"
                      role="radiogroup"
                      aria-label="思考强度设置"
                    >
                      {THINKING_EFFORT_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          role="radio"
                          aria-checked={thinkingEffort === opt.value}
                          data-testid={`settings-effort-${opt.value}`}
                          className={`settings-effort-card${thinkingEffort === opt.value ? ' active' : ''}`}
                          onClick={() => onThinkingEffortChange(opt.value)}
                        >
                          <strong>{opt.label}</strong>
                          <span>{opt.description}</span>
                        </button>
                      ))}
                    </div>
                  </section>
                )}
              </>
            )}

            {activeTab === 'appearance' && (
              <>
                {onThemeChange !== undefined && (
                  <section className="settings-section">
                    <div className="settings-label">明暗模式</div>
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
                  </section>
                )}

                {onSelectPreset !== undefined && activePresetId !== undefined && (
                  <section className="settings-section">
                    <div className="settings-label">主题风格预设</div>
                    <ThemePresetGrid
                      activePresetId={activePresetId}
                      onSelectPreset={onSelectPreset}
                    />
                  </section>
                )}
              </>
            )}

            {activeTab === 'behavior' && (
              <section className="settings-section">
                <div className="settings-label">AI 与画布交互</div>
                <div className="settings-toggle-stack">
                  {onDryRunPreviewToggle !== undefined && (
                    <label className="settings-toggle">
                      <span className="settings-toggle-text">
                        <strong>AI 改写前预览确认</strong>
                        <span>开启后，AI 修改画布前会先在画布展示半透明预览并等待手动确认</span>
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
                  {onAttributionToggle !== undefined && (
                    <label className="settings-toggle">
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
                </div>
              </section>
            )}

            {activeTab === 'collab' && (
              <section className="settings-section">
                <div className="settings-label">身份与协同房间</div>
                {onUserNameChange !== undefined && (
                  <div className="settings-field-block" style={{ marginBottom: 16 }}>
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
                        {collabStatusText ??
                          '开启后通过轻量 WebSocket 房间同步事务，异常自动降级单机'}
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
            )}

            {activeTab === 'data' && (
              <section className="settings-section">
                <div className="settings-label">本地数据管理</div>
                <p className="settings-hint">
                  本机共 <strong>{canvasCount}</strong>{' '}
                  张画布，画布文档与对话记录均保存在当前浏览器本地存储中。
                </p>
                <div className="settings-danger-box">
                  <div className="settings-danger-copy">
                    <strong>重置工作台数据</strong>
                    <span>将删除本机所有画布、对话记录与历史事务，该操作不可撤销。</span>
                  </div>
                  <button type="button" className="settings-danger" onClick={onClearAllCanvas}>
                    清空所有画布与对话记录
                  </button>
                </div>
              </section>
            )}
          </div>
        </div>
      </div>
    </>
  )
}
