/**
 * 三处视图共用的模式选择器(issue #56 / #57)。
 *
 * 视觉层是自定义弹层(原生 `select` 的选项列表无法定制,这是「丑」的根源),
 * 语义层保留一个视觉隐藏的原生 `select`:无障碍读屏与既有测试都按
 * `combobox "Agent 模式"` 定位它,切换走同一条 `onChange`。
 *
 * 三条规则固定在这里:
 * - `aria-label` 统一为「Agent 模式」;
 * - 只有一种模式时不渲染交互控件,降级为 `fallbackLabel` 文本(避免空交互);
 * - `busy` 时禁用并说明原因,由调用方传入当前轮次是否在跑。
 */

import { useEffect, useRef, useState } from 'react'

export interface ModeOption {
  readonly value: string
  readonly label: string
  /** 弹层里的第二行说明;缺省时只显示 label */
  readonly description?: string
}

export interface ModeSelectProps {
  readonly options: readonly ModeOption[]
  readonly value: string
  readonly onChange: (value: string) => void
  /** 本轮 turn 正在执行:选择器禁用,避免中途换 runtime */
  readonly busy?: boolean
  /** 只有一种模式时的降级文案,由调用方决定具体措辞 */
  readonly fallbackLabel: string
  readonly className?: string
  /** 底部快捷跳转至模型与供应商设置 */
  readonly onOpenSettings?: () => void
}

export function ModeSelect({
  options,
  value,
  onChange,
  busy = false,
  fallbackLabel,
  className,
  onOpenSettings,
}: ModeSelectProps) {
  const [openRequested, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  // 运行中不允许切换:弹层不渲染,避免停在禁用状态。
  // 用派生值而非 effect 内 setState(后者会多一次渲染且触发 hooks 规则)。
  const single = options.length <= 1
  const open = openRequested && !busy

  // 点外部 / Esc 关闭;打开期间才挂监听,避免常驻占开销
  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent): void => {
      if (rootRef.current?.contains(event.target as Node) === true) return
      setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  if (single) {
    return (
      <span className={className} data-mode-static="">
        {fallbackLabel}
      </span>
    )
  }

  const current = options.find((option) => option.value === value) ?? options[0]
  const rootClass = className === undefined ? 'mode-select' : `mode-select ${className}`

  // 网关会把工作区路径附在模型名前，紧凑入口保留末段，完整标识仍可悬停或展开查看。
  const label = current?.label ?? fallbackLabel ?? ''
  const shortLabel = label.length > 32 ? label.split('/').pop() || label : label
  return (
    <div ref={rootRef} className={rootClass} data-open={open ? '' : undefined}>
      {/* 语义层:视觉隐藏,但保持 combobox 角色与原生 change 事件 */}
      <select
        className="mode-native"
        aria-label="Agent 模式"
        value={value}
        disabled={busy}
        title={busy ? '本轮结束后可切换模式' : '切换离线演示与真实模型'}
        onChange={(event) => onChange(event.target.value)}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>

      <button
        type="button"
        className="mode-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`当前模式:${current?.label ?? ''}`}
        disabled={busy}
        title={busy ? '本轮结束后可切换模式' : '切换离线演示与真实模型'}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="mode-trigger-label" title={label}>
          {shortLabel}
        </span>
        <span className="mode-trigger-chevron" aria-hidden="true" />
      </button>

      {open && (
        <div className="mode-menu" role="listbox" aria-label="Agent 模式">
          {options.map((option) => {
            const selected = option.value === value
            return (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={selected}
                className={`mode-item${selected ? ' selected' : ''}`}
                onClick={() => {
                  onChange(option.value)
                  setOpen(false)
                }}
              >
                <span className="mode-item-text">
                  <strong>{option.label}</strong>
                  {option.description !== undefined && <span>{option.description}</span>}
                </span>
                {selected && (
                  <span className="mode-item-check" aria-hidden="true">
                    ✓
                  </span>
                )}
              </button>
            )
          })}
          {onOpenSettings !== undefined && (
            <>
              <div className="mode-menu-divider" role="separator" />
              <button
                type="button"
                className="mode-menu-settings-btn"
                data-testid="mode-menu-open-settings"
                onClick={() => {
                  setOpen(false)
                  onOpenSettings()
                }}
              >
                配置模型与供应商…
              </button>
            </>
          )}
        </div>
      )}
    </div>
  )
}
