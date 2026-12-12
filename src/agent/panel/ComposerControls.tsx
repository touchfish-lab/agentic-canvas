/**
 * 首页与工作台共用的输入区紧凑下拉控制组件：
 * 模型与模式选择、标准四档思考强度、画布写入权限。
 */

import { THINKING_EFFORT_OPTIONS, type ThinkingEffort } from '../runtime/providers/types'
import type { ModeOption } from './ModeSelect'

export interface ApplyModeOption {
  readonly preview: boolean
  readonly label: string
  readonly description: string
  readonly testId: string
}

export const APPLY_MODE_GROUP_LABEL = '画布写入权限'
export const APPLY_MODE_OPTIONS: readonly ApplyModeOption[] = [
  {
    preview: false,
    label: '自动执行',
    description: 'AI 改动直接写入画布，随时可撤回',
    testId: 'auto-apply-mode-toggle',
  },
  {
    preview: true,
    label: '改动前确认',
    description: 'AI 改动画布前先展示半透明预览并等待批准',
    testId: 'preview-mode-toggle',
  },
]

export function applyModeTitle(option: ApplyModeOption, active: boolean): string {
  return `${active ? '当前为' : '点击后切换为'}「${option.label}」：${option.description}`
}

export function shortModelName(model: string): string {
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

export function MiniShieldIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 14 14" fill="none" aria-hidden="true">
      <path
        d="M7 1.6L11.5 3.3V6.8C11.5 9.6 9.6 11.7 7 12.6C4.4 11.7 2.5 9.6 2.5 6.8V3.3L7 1.6Z"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export type ComposerMenuKind = 'none' | 'thinking' | 'apply' | 'model'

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

export interface ApplyModeSelectProps {
  readonly previewMode: boolean
  readonly onChange: (preview: boolean) => void
  readonly open: boolean
  readonly onToggle: () => void
  readonly onClose: () => void
  readonly placement?: 'up' | 'down'
  readonly align?: 'left' | 'right'
}

export function ApplyModeSelect({
  previewMode,
  onChange,
  open,
  onToggle,
  onClose,
  placement = 'up',
  align = 'right',
}: ApplyModeSelectProps) {
  const activeApply =
    APPLY_MODE_OPTIONS.find((opt) => opt.preview === previewMode) ?? APPLY_MODE_OPTIONS[0]!
  const popoverClass = [
    'composer-select-popover',
    placement === 'down' ? 'placement-down' : '',
    align === 'right' ? 'align-right' : '',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <div className="composer-select-wrap" data-testid="apply-mode-switch">
      <button
        type="button"
        className={`composer-select-trigger${open ? ' is-open' : ''}${previewMode ? ' is-engaged' : ''}`}
        data-testid="apply-mode-trigger"
        aria-label={APPLY_MODE_GROUP_LABEL}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={applyModeTitle(activeApply, true)}
        onClick={onToggle}
      >
        <MiniShieldIcon />
        <span>{previewMode ? '改动前确认' : '自动执行'}</span>
      </button>
      {open && (
        <div
          className={popoverClass}
          role="listbox"
          aria-label={APPLY_MODE_GROUP_LABEL}
          data-testid="apply-mode-menu"
        >
          <div className="composer-select-head">画布写入权限</div>
          {APPLY_MODE_OPTIONS.map((option) => {
            const selected = option.preview === previewMode
            return (
              <button
                key={option.testId}
                type="button"
                role="option"
                aria-selected={selected}
                data-testid={option.testId}
                className={`composer-select-option${selected ? ' selected' : ''}`}
                onClick={() => {
                  if (!selected) onChange(option.preview)
                  onClose()
                }}
              >
                <span className="composer-select-option-text">
                  <strong>{option.label}</strong>
                  <span>{option.description}</span>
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
  const displayModel = isMock
    ? '离线演示'
    : effectiveActiveModel !== ''
      ? shortModelName(effectiveActiveModel)
      : fallbackLabel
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
                  const shortName = shortModelName(modelId)
                  const selected =
                    !isMock && (group.isActiveProvider ?? true) && effectiveActiveModel === modelId
                  const subtitle =
                    shortName !== modelId
                      ? showGroupHeaders
                        ? modelId
                        : `${group.providerLabel} · ${modelId}`
                      : showGroupHeaders
                        ? undefined
                        : group.providerLabel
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
                        <strong>{shortName}</strong>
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
                <strong>离线演示</strong>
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
