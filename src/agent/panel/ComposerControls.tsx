import { useEffect, useRef, useState } from 'react'
/**
 * 首页与工作台共用的输入区紧凑下拉控制组件：
 * 模型与模式选择、标准四档思考强度、画布写入权限。
 */

import {
  CANVAS_WRITE_MODE_OPTIONS,
  THINKING_EFFORT_OPTIONS,
  type CanvasWriteMode,
  type ThinkingEffort,
} from '../runtime/providers/types'
import type { ModeOption } from './ModeSelect'

function shortModelName(model: string): string {
  const trimmed = model.trim()
  const slashIndex = trimmed.lastIndexOf('/')
  return slashIndex >= 0 && slashIndex < trimmed.length - 1
    ? trimmed.slice(slashIndex + 1)
    : trimmed
}

export function MiniChevronDown() {
  return (
    <svg
      width="11"
      height="11"
      viewBox="0 0 12 12"
      fill="none"
      aria-hidden="true"
      className="composer-select-caret"
    >
      <path
        d="M3 4.5L6 7.5L9 4.5"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function MiniCheck() {
  return (
    <svg width="13" height="13" viewBox="0 0 14 14" fill="none" aria-hidden="true">
      <path
        d="M3 7.4L5.6 10L11 4.4"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function MiniCopyIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 14 14" fill="none" aria-hidden="true">
      <rect
        x="4.5"
        y="4.5"
        width="7"
        height="7"
        rx="1.5"
        stroke="currentColor"
        strokeWidth="1.25"
      />
      <path
        d="M9.5 4.5V3.2C9.5 2.54 8.96 2 8.3 2H3.2C2.54 2 2 2.54 2 3.2V8.3C2 8.96 2.54 9.5 3.2 9.5H4.5"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
      />
    </svg>
  )
}

export interface ThinkingEffortSelectProps {
  readonly value: ThinkingEffort
  readonly onChange: (effort: ThinkingEffort) => void
  readonly open: boolean
  readonly onToggle: () => void
  readonly onClose: () => void
  readonly disabled?: boolean
  readonly placement?: 'up' | 'down'
  readonly align?: 'left' | 'right'
}

export function ThinkingEffortSelect({
  value,
  onChange,
  open,
  onToggle,
  onClose,
  disabled = false,
  placement = 'up',
  align = 'left',
}: ThinkingEffortSelectProps) {
  const currentEffort =
    THINKING_EFFORT_OPTIONS.find((item) => item.value === value) ?? THINKING_EFFORT_OPTIONS[0]!
  const triggerLabel = currentEffort.value === 'none' ? '不思考' : `思考 ${currentEffort.label}`
  const popoverClass = [
    'composer-select-popover',
    placement === 'down' ? 'placement-down' : '',
    align === 'right' ? 'align-right' : '',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <div className="composer-select-wrap">
      <button
        type="button"
        className={`composer-select-trigger${open ? ' is-open' : ''}${currentEffort.value !== 'none' ? ' is-engaged' : ''}`}
        data-testid="thinking-effort-trigger"
        aria-label="选择思考强度"
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        title={`思考强度：${currentEffort.label}（${currentEffort.description}）`}
        onClick={onToggle}
      >
        <span>{triggerLabel}</span>
        <MiniChevronDown />
      </button>
      {open && (
        <div
          className={popoverClass}
          role="listbox"
          aria-label="思考强度"
          data-testid="thinking-effort-menu"
        >
          <div className="composer-select-head">思考强度</div>
          {THINKING_EFFORT_OPTIONS.map((item) => {
            const selected = item.value === value
            return (
              <button
                key={item.value}
                type="button"
                role="option"
                aria-selected={selected}
                data-testid={`thinking-effort-${item.value}`}
                className={`composer-select-option${selected ? ' selected' : ''}`}
                onClick={() => {
                  onChange(item.value)
                  onClose()
                }}
              >
                <span className="composer-select-option-text">
                  <strong>{item.label}</strong>
                  <span>{item.description}</span>
                </span>
                {selected && (
                  <span className="composer-select-check">
                    <MiniCheck />
                  </span>
                )}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

export interface ModelOptionGroup {
  readonly profileId?: string
  readonly providerLabel: string
  readonly defaultModel?: string
  readonly models: readonly string[]
  readonly isActiveProvider?: boolean
}

export interface ModelConfigSelectProps {
  readonly isMock: boolean
  readonly activeModelName?: string
  readonly defaultModelName?: string
  readonly providerLabel?: string
  readonly configuredModels?: readonly string[]
  readonly modelGroups?: readonly ModelOptionGroup[]
  readonly onSelectProviderModel?: (profileId: string, modelId: string) => void
  readonly customModel: string
  readonly onCustomModelChange: (model: string) => void
  readonly modeOptions?: readonly ModeOption[]
  readonly activeMode?: string
  readonly onModeChange?: (value: string) => void
  readonly onOpenSettings?: () => void
  readonly open: boolean
  readonly onToggle: () => void
  readonly onClose: () => void
  readonly disabled?: boolean
  readonly placement?: 'up' | 'down'
  readonly align?: 'left' | 'right'
  readonly fallbackLabel?: string
}

export function ModelConfigSelect({
  isMock,
  activeModelName,
  defaultModelName,
  providerLabel,
  configuredModels = [],
  modelGroups,
  onSelectProviderModel,
  customModel,
  onCustomModelChange,
  modeOptions,
  onModeChange,
  onOpenSettings,
  open,
  onToggle,
  onClose,
  disabled = false,
  placement = 'up',
  align = 'left',
  fallbackLabel = '模型',
}: ModelConfigSelectProps) {
  const effectiveActiveModel =
    !isMock && activeModelName !== undefined && activeModelName !== ''
      ? activeModelName
      : !isMock && customModel !== ''
        ? customModel
        : ''
  const mockLabel =
    modeOptions?.find((option) => option.value === 'mock')?.label ?? 'Mock（离线演示）'
  const resolvedGroups: readonly ModelOptionGroup[] =
    modelGroups !== undefined && modelGroups.length > 0
      ? modelGroups.filter((group) => group.models.length > 0)
      : configuredModels.length > 0
        ? [
            {
              providerLabel: providerLabel ?? '已配置模型',
              defaultModel: defaultModelName,
              models: configuredModels,
              isActiveProvider: true,
            },
          ]
        : []
  const hasConfiguredModels = resolvedGroups.length > 0
  const showGroupHeaders = resolvedGroups.length > 1
  const providersByShortName = new Map<string, Set<string>>()
  const sameGroupShortCounts = new Map<string, number>()
  resolvedGroups.forEach((group, groupIndex) => {
    const groupKey = group.profileId ?? `${group.providerLabel}-${groupIndex}`
    for (const modelId of group.models) {
      const shortKey = shortModelName(modelId)
      let providers = providersByShortName.get(shortKey)
      if (providers === undefined) {
        providers = new Set<string>()
        providersByShortName.set(shortKey, providers)
      }
      providers.add(groupKey)
      const localKey = `${groupKey}::${shortKey}`
      sameGroupShortCounts.set(localKey, (sameGroupShortCounts.get(localKey) ?? 0) + 1)
    }
  })
  const activeGroup =
    resolvedGroups.find((group) => group.isActiveProvider === true) ??
    resolvedGroups.find((group) => group.models.includes(effectiveActiveModel))
  const activeShortName = effectiveActiveModel !== '' ? shortModelName(effectiveActiveModel) : ''
  const activeHasCrossProviderCollision =
    activeShortName !== '' && (providersByShortName.get(activeShortName)?.size ?? 0) > 1
  const activeProviderPrefix = activeGroup?.providerLabel ?? providerLabel
  const displayModel = isMock
    ? mockLabel
    : effectiveActiveModel !== ''
      ? activeHasCrossProviderCollision && activeProviderPrefix !== undefined
        ? `${activeProviderPrefix} · ${activeShortName}`
        : activeShortName
      : fallbackLabel
  const hasMockOption =
    !hasConfiguredModels ||
    (onModeChange !== undefined &&
      (modeOptions === undefined || modeOptions.some((option) => option.value === 'mock')))
  const popoverClass = [
    'composer-select-popover',
    'model-select-popover',
    placement === 'down' ? 'placement-down' : '',
    align === 'right' ? 'align-right' : '',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <div className="composer-select-wrap model-override-wrap">
      <button
        type="button"
        className={`composer-select-trigger composer-model-trigger${open ? ' is-open' : ''}`}
        data-testid="model-config-trigger"
        aria-label={effectiveActiveModel ? `当前模型：${effectiveActiveModel}` : displayModel}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        title={
          effectiveActiveModel !== ''
            ? `当前模型：${effectiveActiveModel}，点击切换`
            : isMock
              ? '当前为离线演示模式，点击选择或配置模型'
              : '选择或配置大模型'
        }
        onClick={onToggle}
      >
        <span className="composer-model-label">{displayModel}</span>
        <MiniChevronDown />
      </button>
      {open && (
        <div
          className={popoverClass}
          role="listbox"
          aria-label="已配置的模型"
          data-testid="model-config-popover"
        >
          <div className="composer-select-head">模型</div>
          <div className="model-select-scroll">
            {resolvedGroups.map((group, groupIndex) => (
              <div
                key={group.profileId ?? `${group.providerLabel}-${groupIndex}`}
                className="model-select-group"
              >
                {showGroupHeaders && <div className="model-group-label">{group.providerLabel}</div>}
                {group.models.map((modelId) => {
                  const groupKey = group.profileId ?? `${group.providerLabel}-${groupIndex}`
                  const shortName = shortModelName(modelId)
                  const hasCrossProviderCollision =
                    (providersByShortName.get(shortName)?.size ?? 0) > 1
                  const hasSameProviderCollision =
                    (sameGroupShortCounts.get(`${groupKey}::${shortName}`) ?? 0) > 1
                  const primaryLabel = hasCrossProviderCollision
                    ? `${group.providerLabel} · ${hasSameProviderCollision ? modelId : shortName}`
                    : hasSameProviderCollision
                      ? modelId
                      : shortName
                  const selected =
                    !isMock && (group.isActiveProvider ?? true) && effectiveActiveModel === modelId
                  const subtitle =
                    shortName !== modelId && !primaryLabel.endsWith(modelId)
                      ? showGroupHeaders || hasCrossProviderCollision
                        ? modelId
                        : `${group.providerLabel} · ${modelId}`
                      : !showGroupHeaders && !hasCrossProviderCollision
                        ? group.providerLabel
                        : undefined
                  return (
                    <button
                      key={`${group.profileId ?? groupIndex}:${modelId}`}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      className={`composer-select-option${selected ? ' selected' : ''}`}
                      onClick={() => {
                        if (
                          group.profileId !== undefined &&
                          !group.isActiveProvider &&
                          onSelectProviderModel !== undefined
                        ) {
                          onSelectProviderModel(group.profileId, modelId)
                          onClose()
                          return
                        }
                        if (isMock) onModeChange?.('real')
                        const groupDefault = group.defaultModel ?? defaultModelName
                        onCustomModelChange(
                          groupDefault !== undefined && modelId === groupDefault ? '' : modelId,
                        )
                        onClose()
                      }}
                    >
                      <span className="composer-select-option-text">
                        <strong>{primaryLabel}</strong>
                        {subtitle !== undefined && <span>{subtitle}</span>}
                      </span>
                      {selected && (
                        <span className="composer-select-check">
                          <MiniCheck />
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            ))}
          </div>

          {hasConfiguredModels && hasMockOption && (
            <div className="composer-select-divider" role="separator" />
          )}

          {hasMockOption && (
            <button
              type="button"
              role="option"
              aria-selected={isMock}
              className={`composer-select-option${isMock ? ' selected' : ''}`}
              onClick={() => {
                if (!isMock) onModeChange?.('mock')
                onClose()
              }}
            >
              <span className="composer-select-option-text">
                <strong>{mockLabel}</strong>
                <span>
                  {hasConfiguredModels
                    ? '内置本地示例，不调用外部接口'
                    : '尚未配置大模型供应商与密钥'}
                </span>
              </span>
              {isMock && (
                <span className="composer-select-check">
                  <MiniCheck />
                </span>
              )}
            </button>
          )}

          {onOpenSettings !== undefined && (
            <>
              <div className="composer-select-divider" role="separator" />
              <button
                type="button"
                className="composer-select-footer-btn"
                onClick={() => {
                  onClose()
                  onOpenSettings()
                }}
              >
                {hasConfiguredModels ? '管理服务商与模型…' : '前往配置服务商与模型…'}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  )
}

export function MiniEditIcon() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 14 14"
      fill="none"
      aria-hidden="true"
      className="composer-mode-icon"
    >
      <path
        d="M9.6 2.2L11.8 4.4L5 11.2L2.2 11.8L2.8 9L9.6 2.2Z"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function MiniLockIcon() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 14 14"
      fill="none"
      aria-hidden="true"
      className="composer-mode-icon"
    >
      <rect
        x="3"
        y="6.2"
        width="8"
        height="5.6"
        rx="1.5"
        stroke="currentColor"
        strokeWidth="1.35"
      />
      <path
        d="M4.7 6.2V4.7C4.7 3.43 5.73 2.4 7 2.4C8.27 2.4 9.3 3.43 9.3 4.7V6.2"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
      />
    </svg>
  )
}

export interface CanvasWriteModeSelectProps {
  readonly value: CanvasWriteMode
  readonly onChange: (mode: CanvasWriteMode) => void
  readonly open: boolean
  readonly onToggle: () => void
  readonly onClose: () => void
  readonly disabled?: boolean
  readonly placement?: 'up' | 'down'
  readonly align?: 'left' | 'right'
}

export function CanvasWriteModeSelect({
  value,
  onChange,
  open,
  onToggle,
  onClose,
  disabled = false,
  placement = 'up',
  align = 'left',
}: CanvasWriteModeSelectProps) {
  const current =
    CANVAS_WRITE_MODE_OPTIONS.find((item) => item.value === value) ?? CANVAS_WRITE_MODE_OPTIONS[0]!
  const isAsk = current.value === 'ask'
  const triggerLabel = isAsk ? '只读' : '编辑'
  const popoverClass = [
    'composer-select-popover',
    placement === 'down' ? 'placement-down' : '',
    align === 'right' ? 'align-right' : '',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <div className="composer-select-wrap">
      <button
        type="button"
        className={`composer-select-trigger composer-write-mode-trigger${open ? ' is-open' : ''}${isAsk ? ' is-engaged is-read-only' : ''}`}
        data-testid="canvas-write-mode-trigger"
        data-write-mode={current.value}
        aria-label={`选择画布权限模式：当前${current.label}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        title={`画布权限：${current.label}（${current.description}）`}
        onClick={onToggle}
      >
        {isAsk ? <MiniLockIcon /> : <MiniEditIcon />}
        <span>{triggerLabel}</span>
        <MiniChevronDown />
      </button>
      {open && (
        <div
          className={popoverClass}
          role="listbox"
          aria-label="画布权限模式"
          data-testid="canvas-write-mode-menu"
        >
          <div className="composer-select-head">画布权限</div>
          {CANVAS_WRITE_MODE_OPTIONS.map((item) => {
            const selected = item.value === value
            return (
              <button
                key={item.value}
                type="button"
                role="option"
                aria-selected={selected}
                data-testid={`canvas-write-mode-${item.value}`}
                className={`composer-select-option${selected ? ' selected' : ''}`}
                onClick={() => {
                  onChange(item.value)
                  onClose()
                }}
              >
                <span className="composer-select-option-text">
                  <strong className="composer-write-mode-option-title">
                    {item.value === 'ask' ? <MiniLockIcon /> : <MiniEditIcon />}
                    <span>{item.label}</span>
                  </strong>
                  <span>{item.description}</span>
                </span>
                {selected && (
                  <span className="composer-select-check">
                    <MiniCheck />
                  </span>
                )}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

export type WorkbenchModelProps = Omit<ModelConfigSelectProps, 'open' | 'onToggle' | 'onClose'>
export function WorkbenchControls({
  model,
  effort,
  onEffort,
  writeMode = 'edit',
  onWriteMode,
  disabled = false,
}: {
  model?: WorkbenchModelProps
  effort: ThinkingEffort
  onEffort?: (e: ThinkingEffort) => void
  writeMode?: CanvasWriteMode
  onWriteMode?: (mode: CanvasWriteMode) => void
  disabled?: boolean
}) {
  const [menu, setMenu] = useState<'model' | 'thinking' | 'writeMode' | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const controlsDisabled = disabled || model?.disabled === true
  useEffect(() => {
    if (!menu) return
    const close = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setMenu(null)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenu(null)
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', escape)
    }
  }, [menu])
  if (!model && !onEffort && !onWriteMode) return null
  return (
    <div className="composer-controls-bar" ref={root}>
      {model && (
        <ModelConfigSelect
          {...model}
          disabled={controlsDisabled}
          open={menu === 'model'}
          onToggle={() => setMenu(menu === 'model' ? null : 'model')}
          onClose={() => setMenu(null)}
        />
      )}
      {onWriteMode && (
        <CanvasWriteModeSelect
          value={writeMode}
          onChange={onWriteMode}
          disabled={controlsDisabled}
          open={menu === 'writeMode'}
          onToggle={() => setMenu(menu === 'writeMode' ? null : 'writeMode')}
          onClose={() => setMenu(null)}
        />
      )}
      {onEffort && (
        <ThinkingEffortSelect
          value={effort}
          onChange={onEffort}
          disabled={controlsDisabled}
          open={menu === 'thinking'}
          onToggle={() => setMenu(menu === 'thinking' ? null : 'thinking')}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  )
}
