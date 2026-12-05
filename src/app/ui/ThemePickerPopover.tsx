/**
 * 主题预设选择器：提供 8 套耐看主题色卡网格与顶栏快选弹出层。
 */

import {
  DARK_THEME_PRESETS,
  DEFAULT_DARK_PRESET,
  DEFAULT_LIGHT_PRESET,
  LIGHT_THEME_PRESETS,
  type ThemePreset,
  type ThemePresetId,
} from '../themePresets'
import type { WorkspaceTheme } from '../workspaceTheme'
import { MonitorIcon, MoonIcon, SparklesIcon, SunIcon } from './icons'

export interface ThemePresetGridProps {
  readonly activePresetId: ThemePresetId
  readonly onSelectPreset: (id: ThemePresetId) => void
}

function PresetCard({
  preset,
  active,
  onSelect,
}: {
  readonly preset: ThemePreset
  readonly active: boolean
  readonly onSelect: () => void
}) {
  const isDefault = preset.id === DEFAULT_LIGHT_PRESET || preset.id === DEFAULT_DARK_PRESET
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      data-testid={`theme-preset-${preset.id}`}
      className={`theme-preset-card${active ? ' active' : ''}`}
      title={preset.description}
      onClick={onSelect}
    >
      <span className="theme-preset-swatches" aria-hidden="true">
        <span className="theme-swatch-bg" style={{ background: preset.swatchBg }}>
          <span className="theme-swatch-dot" style={{ background: preset.swatchAccent }} />
        </span>
      </span>
      <span className="theme-preset-meta">
        {/* 只展示主题名称：code 是设计文档里的内部编号（保留给规格与测试），不对用户展示 */}
        <strong>{preset.name}</strong>
        <span>{isDefault ? `${preset.enName} · 默认` : preset.enName}</span>
      </span>
    </button>
  )
}

export function ThemePresetGrid({ activePresetId, onSelectPreset }: ThemePresetGridProps) {
  return (
    <div className="theme-preset-groups" role="radiogroup" aria-label="8 套外观主题预设">
      <div className="theme-preset-group">
        <div className="theme-preset-group-label">浅色系 (4)</div>
        <div className="theme-preset-grid">
          {LIGHT_THEME_PRESETS.map((preset) => (
            <PresetCard
              key={preset.id}
              preset={preset}
              active={activePresetId === preset.id}
              onSelect={() => onSelectPreset(preset.id)}
            />
          ))}
        </div>
      </div>

      <div className="theme-preset-group">
        <div className="theme-preset-group-label">深色系 (4)</div>
        <div className="theme-preset-grid">
          {DARK_THEME_PRESETS.map((preset) => (
            <PresetCard
              key={preset.id}
              preset={preset}
              active={activePresetId === preset.id}
              onSelect={() => onSelectPreset(preset.id)}
            />
          ))}
        </div>
      </div>
    </div>
  )
}

export interface ThemePickerPopoverProps {
  readonly themeMode: WorkspaceTheme
  readonly onThemeModeChange: (mode: WorkspaceTheme) => void
  readonly activePresetId: ThemePresetId
  readonly onSelectPreset: (id: ThemePresetId) => void
  readonly onOpenShowcase?: () => void
}

export function ThemePickerPopover({
  themeMode,
  onThemeModeChange,
  activePresetId,
  onSelectPreset,
  onOpenShowcase,
}: ThemePickerPopoverProps) {
  return (
    <div
      className="topbar-popover theme-picker-popover"
      role="dialog"
      aria-label="选择工作台主题预设"
      data-testid="theme-picker-popover"
    >
      <div className="theme-picker-head">
        <strong>工作台主题</strong>
        <div className="theme-mode-mini" role="radiogroup" aria-label="明暗模式">
          <button
            type="button"
            role="radio"
            aria-checked={themeMode === 'light'}
            className={`theme-mode-mini-btn${themeMode === 'light' ? ' active' : ''}`}
            title="浅色模式"
            onClick={() => onThemeModeChange('light')}
          >
            <SunIcon size={12} />
            <span>浅</span>
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={themeMode === 'dark'}
            className={`theme-mode-mini-btn${themeMode === 'dark' ? ' active' : ''}`}
            title="深色模式"
            onClick={() => onThemeModeChange('dark')}
          >
            <MoonIcon size={12} />
            <span>深</span>
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={themeMode === 'system'}
            className={`theme-mode-mini-btn${themeMode === 'system' ? ' active' : ''}`}
            title="跟随系统"
            onClick={() => onThemeModeChange('system')}
          >
            <MonitorIcon size={12} />
            <span>自动</span>
          </button>
        </div>
      </div>

      <ThemePresetGrid activePresetId={activePresetId} onSelectPreset={onSelectPreset} />

      {onOpenShowcase !== undefined && (
        <button
          type="button"
          className="theme-showcase-link"
          data-testid="popover-open-showcase-btn"
          onClick={onOpenShowcase}
        >
          <SparklesIcon size={13} />
          <span>查看炫彩产品展示页</span>
        </button>
      )}
    </div>
  )
}
