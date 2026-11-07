/**
 * 三处视图共用的模式选择器(issue #56)。
 *
 * 落地页、画布工具栏与对话流面板原本各写一份,容易出现「有的地方能切、有的地方只是文字」
 * 这类不一致。把三条规则固定在这里:
 * - `aria-label` 统一为「Agent 模式」(测试与无障碍都依赖它);
 * - 只有一种模式时不渲染交互控件,降级为 `fallbackLabel` 文本(避免空交互);
 * - `busy` 时禁用并说明原因,由调用方传入当前轮次是否在跑。
 */

export interface ModeOption {
  readonly value: string
  readonly label: string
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
}

export function ModeSelect({
  options,
  value,
  onChange,
  busy = false,
  fallbackLabel,
  className,
}: ModeSelectProps) {
  const single = options.length <= 1
  if (single) {
    return (
      <span className={className} data-mode-static="">
        {fallbackLabel}
      </span>
    )
  }

  const classNames = className === undefined ? 'mode-select' : `mode-select ${className}`
  return (
    <select
      className={classNames}
      aria-label="Agent 模式"
      value={value}
      disabled={busy}
      title={busy ? '本轮结束后可切换模式' : '切换 Mock / 真实 provider'}
      onChange={(event) => onChange(event.target.value)}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  )
}
