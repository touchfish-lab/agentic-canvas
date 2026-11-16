/**
 * 设置抽屉(issue #57):右侧滑出,不离开当前画布。
 *
 * 只承载「用户可见且当前实现真的支持」的设置项,不摆空开关:
 * - 模型:Mock / 已配置的真实 provider,切换即生效并持久化;
 * - 外观:环境光效开关 + 归因着色开关;
 * - 协同:多人实时协同开关(D18 单机/协同降级切换);
 * - 数据:清空本机全部画布与对话记录(带二次确认)。
 *
 * 密钥永远不在浏览器侧出现,因此这里不提供 key 输入框 —— 只显示读取到的状态。
 */

import { useEffect, useRef } from 'react'
import type { ModeOption } from '../../agent/panel'
import { describeModeShort } from '../modeLabel'
import { CloseIcon, SparklesIcon } from './icons'

export interface SettingsDrawerProps {
  readonly open: boolean
  readonly onClose: () => void
  readonly modeOptions: readonly ModeOption[]
  readonly activeMode: string
  readonly onModeChange: (value: string) => void
  /** 完整模式文案(含「模式」与模型名),用于「当前:」一行 */
  readonly modeLabel: string
  /** 原始 provider 标签,供页脚短标签使用(不能传 modeLabel,会重复拼接模型名) */
  readonly runtimeLabel: string
  /** 原始模型名,供页脚短标签使用 */
  readonly runtimeModel?: string
  readonly ambientEnabled: boolean
  readonly onAmbientToggle: (enabled: boolean) => void
  readonly workspaceDark: boolean
  readonly onWorkspaceDarkToggle: (dark: boolean) => void
  readonly attributionEnabled?: boolean
  readonly onAttributionToggle?: (enabled: boolean) => void
  readonly collabEnabled?: boolean
  readonly onCollabToggle?: (enabled: boolean) => void
  readonly collabStatusText?: string
  readonly onClearAllCanvas: () => void
  readonly canvasCount: number
}

export function SettingsDrawer({
  open,
  onClose,
  modeOptions,
  activeMode,
  onModeChange,
  modeLabel,
  runtimeLabel,
  runtimeModel,
  ambientEnabled,
  onAmbientToggle,
  workspaceDark,
  onWorkspaceDarkToggle,
  attributionEnabled = false,
  onAttributionToggle,
  collabEnabled = false,
  onCollabToggle,
  collabStatusText,
  onClearAllCanvas,
  canvasCount,
}: SettingsDrawerProps) {
  const panelRef = useRef<HTMLDivElement>(null)

  // Esc 关闭:抽屉打开时接管,避免用户找不到出口
  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    panelRef.current?.focus()
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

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
            <span>工作台偏好</span>
          </div>
          <button type="button" className="settings-close" aria-label="关闭设置" onClick={onClose}>
            <CloseIcon size={16} />
          </button>
        </header>

        <div className="settings-body">
          <section className="settings-section">
            <div className="settings-label">模型</div>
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
                未检测到真实 provider。在项目根目录配置 <code>.env</code> 的
                <code>VITE_AGENT_PROVIDER</code> 与 <code>VITE_AGENT_MODEL</code> 后重启开发服务器。
              </p>
            )}
            <p className="settings-note">密钥只存在于服务端代理，浏览器永远不会读取到。</p>
          </section>

          <section className="settings-section">
            <div className="settings-label">外观与画布</div>
            <label className="settings-toggle" style={{ marginTop: 8 }}>
              <span className="settings-toggle-text">
                <strong>环境光效</strong>
                <span>强调色随时间缓慢漂移，关闭后保持固定</span>
              </span>
              <input
                type="checkbox"
                className="settings-switch"
                checked={ambientEnabled}
                onChange={(event) => onAmbientToggle(event.target.checked)}
              />
            </label>
            <label className="settings-toggle" style={{ marginTop: 8 }}>
              <span className="settings-toggle-text">
                <strong>深色工作台</strong>
                <span>默认关闭，保留浅色画布；开启后使用深色艺术家外壳</span>
              </span>
              <input
                type="checkbox"
                className="settings-switch"
                data-testid="settings-theme-switch"
                checked={workspaceDark}
                onChange={(event) => onWorkspaceDarkToggle(event.target.checked)}
              />
            </label>
            {onAttributionToggle !== undefined && (
              <label className="settings-toggle" style={{ marginTop: 8 }}>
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
          </section>

          {onCollabToggle !== undefined && (
            <section className="settings-section">
              <div className="settings-label">协同通道</div>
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
            </section>
          )}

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
          <span>Canvas AI · M2</span>
          <span>{describeModeShort(runtimeLabel, runtimeModel)}</span>
        </footer>
      </div>
    </>
  )
}
