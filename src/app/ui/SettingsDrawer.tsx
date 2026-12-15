/**
 * 独立居中设置弹窗（Linear 双栏架构）：基于 Radix Dialog + Tabs + Switch 原语构建。
 * 左侧垂直分类导航 + 右侧独立配置面板，不遮挡工作台结构且支持快速切换。
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Button } from '@components/ui/button'
import { Dialog, DialogBackdrop, DialogContent, DialogTitle } from '@components/ui/dialog'
import { Input } from '@components/ui/input'
import { Switch } from '@components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@components/ui/tabs'
import type { ModeOption } from '../../agent/panel'
import { THINKING_EFFORT_OPTIONS, type ThinkingEffort } from '../../agent/runtime'
import { EditorFocusScope } from './ConfirmDialog'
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
  SearchIcon,
  ShareIcon,
  SlidersIcon,
  SparklesIcon,
  SunIcon,
} from './icons'
import { ProviderSettingsSection } from './ProviderSettingsSection'
import { ThemePresetGrid } from './ThemePickerPopover'
import { WebSearchSettingsSection } from './WebSearchSettingsSection'

export type SettingsTabId = 'models' | 'search' | 'appearance' | 'behavior' | 'collab' | 'data'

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
    label: '模型',
    title: '模型',
    subtitle: '管理大模型连接与思考深度',
    icon: SparklesIcon,
  },
  {
    id: 'search',
    label: '搜索',
    title: '搜索',
    subtitle: '配置联网搜索引擎与密钥',
    icon: SearchIcon,
  },
  {
    id: 'appearance',
    label: '外观',
    title: '外观',
    subtitle: '主题模式与配色风格',
    icon: PaletteIcon,
  },
  {
    id: 'behavior',
    label: '画布',
    title: '画布',
    subtitle: '元素来源标记',
    icon: SlidersIcon,
  },
  {
    id: 'collab',
    label: '协作',
    title: '协作',
    subtitle: '个人昵称与多人协作',
    icon: ShareIcon,
  },
  {
    id: 'data',
    label: '存储',
    title: '存储',
    subtitle: '本地画布数据与重置',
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
  readonly onProviderSettingsSaved?: (next: ProviderSettingsView, keepMode?: boolean) => void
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
  readonly userName?: string
  readonly onUserNameChange?: (name: string) => void
  readonly onClearAllCanvas: () => void
  readonly canvasCount: number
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
    if (locate === 'provider') {
      const scope: ParentNode = panelRef.current ?? document
      const card = scope.querySelector<HTMLElement>('[data-testid="provider-config-card"]')
      if (card !== null && typeof card.scrollIntoView === 'function') {
        card.scrollIntoView({ block: 'start' })
      }
      scope.querySelector<HTMLElement>('[data-testid="provider-api-key-input"]')?.focus()
    }
  }, [locate])

  const hasRealProvider = modeOptions.length > 1
  const currentTab = SETTINGS_TABS.find((tab) => tab.id === activeTab) ?? SETTINGS_TABS[0]!

  return (
    <Dialog open modal={false} onOpenChange={(next) => !next && onClose()}>
      <DialogBackdrop unstyled className="settings-scrim" onClick={onClose} aria-hidden="true" />
      <DialogContent
        unstyled
        ref={panelRef}
        className="settings-drawer settings-modal"
        aria-label="设置"
        tabIndex={-1}
        data-testid="settings-drawer"
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => {
          if (event.isComposing || event.keyCode === 229) {
            event.preventDefault()
            return
          }
          event.preventDefault()
          latestOnCloseRef.current()
        }}
        onPointerDownOutside={(event) => event.preventDefault()}
        onFocusOutside={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
      >
        <EditorFocusScope onClose={onClose}>
          <DialogTitle unstyled className="sr-only">
            设置
          </DialogTitle>
          <Tabs
            value={activeTab}
            onValueChange={(next) => setActiveTab(next as SettingsTabId)}
            orientation="vertical"
            className="settings-tabs-root"
          >
            <aside className="settings-sidebar" aria-label="设置分类导航">
              <div className="settings-sidebar-head">
                <strong>设置</strong>
              </div>

              <TabsList unstyled className="settings-nav" aria-label="设置分类">
                {SETTINGS_TABS.map((tab) => {
                  const Icon = tab.icon
                  const selected = activeTab === tab.id
                  return (
                    <TabsTrigger
                      unstyled
                      key={tab.id}
                      value={tab.id}
                      id={`settings-tab-${tab.id}`}
                      data-testid={`settings-nav-${tab.id}`}
                      className={`settings-nav-item${selected ? ' active' : ''}`}
                      onClick={() => setActiveTab(tab.id)}
                    >
                      <Icon size={15} />
                      <span>{tab.label}</span>
                    </TabsTrigger>
                  )
                })}
              </TabsList>

              <footer className="settings-foot">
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
                <Button
                  unstyled
                  type="button"
                  className="settings-close"
                  aria-label="关闭设置"
                  onClick={onClose}
                >
                  <CloseIcon size={15} />
                </Button>
              </header>

              <TabsContent
                unstyled
                value={currentTab.id}
                forceMount
                className="settings-body"
                id={`settings-panel-${currentTab.id}`}
                aria-labelledby={`settings-tab-${currentTab.id}`}
                data-testid={`settings-page-${currentTab.id}`}
              >
                {activeTab === 'models' && (
                  <>
                    <section className="settings-section">
                      <div className="settings-label">运行模式</div>
                      {hasRealProvider ? (
                        <div
                          className="settings-mode-list"
                          role="radiogroup"
                          aria-label="Agent 模式"
                        >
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
                                    ? '内置本地示例，无需配置密钥'
                                    : '当前使用的在线模型'}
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
                          尚未配置在线模型，可在下方填写服务商与 API Key，保存后即刻生效。
                        </p>
                      )}
                    </section>

                    {onProviderSettingsSaved !== undefined && (
                      <section className="settings-section">
                        <div className="settings-label">服务商</div>
                        <ProviderSettingsSection
                          settings={providerSettings}
                          loading={providerSettingsLoading}
                          onSaved={onProviderSettingsSaved}
                          extraModelsByProvider={extraModelsByProvider}
                          onExtraModelsChange={onExtraModelsChange}
                        />
                        <p className="settings-note">密钥仅保存在本地服务，不会暴露给网页。</p>
                      </section>
                    )}

                    {onThinkingEffortChange !== undefined && (
                      <section className="settings-section">
                        <div className="settings-label">思考强度</div>
                        <p className="settings-hint">
                          控制 AI 生成前的思考深度（对应 <code>none</code> / <code>low</code> /{' '}
                          <code>high</code> / <code>max</code>）。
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

                {activeTab === 'search' && onProviderSettingsSaved !== undefined && (
                  <section className="settings-section">
                    <div className="settings-label">搜索引擎</div>
                    <WebSearchSettingsSection
                      settings={providerSettings}
                      loading={providerSettingsLoading}
                      onSaved={(next) => onProviderSettingsSaved(next, true)}
                    />
                    <p className="settings-note">搜索密钥仅保存在本地服务，不会暴露给网页。</p>
                  </section>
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
                      {onAttributionToggle !== undefined && (
                        <label className="settings-toggle">
                          <span className="settings-toggle-text">
                            <strong>显示来源标记</strong>
                            <span>在画布元素上用角标区分我、AI 与协作者创建的内容</span>
                          </span>
                          <Switch
                            unstyled
                            className="settings-switch"
                            data-testid="settings-attribution-switch"
                            aria-label="显示来源标记"
                            checked={attributionEnabled}
                            onCheckedChange={onAttributionToggle}
                          />
                        </label>
                      )}
                    </div>
                  </section>
                )}

                {activeTab === 'collab' && (
                  <section className="settings-section">
                    <div className="settings-label">身份与多人协作</div>
                    {onUserNameChange !== undefined && (
                      <div className="settings-field-block mb-4">
                        <label className="settings-field-label" htmlFor="settings-user-name">
                          我的显示名称
                        </label>
                        <Input
                          unstyled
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
                          <strong>多人协作</strong>
                          <span>
                            {collabStatusText ?? '开启后可通过房间链接邀请他人一起编辑画布'}
                          </span>
                        </span>
                        <Switch
                          unstyled
                          className="settings-switch"
                          data-testid="settings-collab-switch"
                          aria-label="多人协作"
                          checked={collabEnabled}
                          onCheckedChange={onCollabToggle}
                        />
                      </label>
                    )}
                  </section>
                )}

                {activeTab === 'data' && (
                  <section className="settings-section">
                    <div className="settings-label">本地数据管理</div>
                    <p className="settings-hint">
                      本机共 <strong className="tabular-nums">{canvasCount}</strong>{' '}
                      张画布，画布文档与对话记录均保存在当前浏览器本地存储中。
                    </p>
                    <div className="settings-danger-box">
                      <div className="settings-danger-copy">
                        <strong>重置工作台数据</strong>
                        <span>将删除本机所有画布、对话记录与历史事务，该操作不可撤销。</span>
                      </div>
                      <Button
                        unstyled
                        type="button"
                        className="settings-danger"
                        onClick={onClearAllCanvas}
                      >
                        清空所有画布与对话记录
                      </Button>
                    </div>
                  </section>
                )}
              </TabsContent>
            </div>
          </Tabs>
        </EditorFocusScope>
      </DialogContent>
    </Dialog>
  )
}
