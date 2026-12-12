/**
 * 快捷键帮助面板(issue #157)。
 *
 * 按「画布 / 全局 / 对话输入」三组列出应用已实现的全部快捷键,清单取自 `shortcutCatalog.ts`
 * (每一条都到源码逐条核实过)。按键经 `shortcutLabel` 按当前平台格式化,与悬停提示、命令面板四处一致。
 *
 * 由调用方条件渲染,「挂载即打开、卸载即关闭」,与 `ConfirmDialog` 走同一套模态守卫:
 * - 打开后焦点落在面板容器上(读屏软件从标题开始读),Tab / Shift+Tab 只在面板内循环;
 * - 按 Esc 或再按一次 `?` 关闭,关闭后焦点归还给打开前的焦点元素;
 * - 打开期间登记为模态层,面板以外的界面被标记为 inert,画布 / 全局快捷键随之被屏蔽。
 */

import { useLayoutEffect, useRef, useState } from 'react'
import {
  canReceiveFocus,
  getTabbableElements,
  isTopModalLayer,
  registerModalLayer,
  syncModalLayerInert,
} from '../../canvas/interactions/modalGuard'
import {
  detectKeyboardPlatform,
  formatShortcut,
  keyboardPlatformName,
  type KeyboardPlatform,
} from '../shortcutLabel'
import { SHORTCUT_GROUPS } from '../shortcutCatalog'
import { CloseIcon, SearchIcon } from './icons'

export interface ShortcutsHelpProps {
  /** 标题节点 id,供 aria-labelledby 引用 */
  readonly titleId: string
  /** 关闭面板:Esc、再按一次 `?`、点击关闭按钮或遮罩空白处 */
  readonly onClose: () => void
  /**
   * 打开前的焦点元素已不在文档中时(例如经命令面板打开、焦点原在命令面板输入框)的焦点归还目标;
   * 打开前的焦点元素仍可用时优先归还给它
   */
  readonly returnFocusTo?: () => HTMLElement | null
  /** 按键文案使用的平台,缺省按当前浏览器判定 */
  readonly platform?: KeyboardPlatform
}

/** 在面板内按 Tab / Shift+Tab 移动焦点:始终循环,不交给浏览器默认行为,避免焦点离开面板 */
function moveFocusWithinDialog(event: KeyboardEvent, dialog: HTMLDivElement): void {
  const tabbables = getTabbableElements(dialog)
  event.preventDefault()
  if (tabbables.length === 0) {
    dialog.focus()
    return
  }
  const activeIndex = tabbables.findIndex((element) => element === document.activeElement)
  const nextIndex =
    activeIndex < 0
      ? // 焦点在面板容器上(不可顺序聚焦):正向从首个、反向从末个开始
        event.shiftKey
        ? tabbables.length - 1
        : 0
      : (activeIndex + (event.shiftKey ? -1 : 1) + tabbables.length) % tabbables.length
  tabbables[nextIndex]?.focus()
}

export function ShortcutsHelp({
  titleId,
  onClose,
  returnFocusTo,
  platform = detectKeyboardPlatform(),
}: ShortcutsHelpProps) {
  const [query, setQuery] = useState('')
  const keyword = query.trim().toLowerCase()
  const groups = SHORTCUT_GROUPS.map((group) => ({
    ...group,
    rows: group.rows.filter((row) =>
      [group.title, row.action, ...row.keys.map((tokens) => formatShortcut(tokens, platform))].some(
        (text) => text.toLowerCase().includes(keyword),
      ),
    ),
  })).filter((group) => group.rows.length > 0)
  const backdropRef = useRef<HTMLDivElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  // 回调与归还目标每次渲染后同步到 ref:模态生命周期副作用只执行一次,不随父组件重渲染而重置
  const latestRef = useRef({ onClose, returnFocusTo })
  useLayoutEffect(() => {
    latestRef.current = { onClose, returnFocusTo }
  })

  useLayoutEffect(() => {
    const backdrop = backdropRef.current
    const dialog = dialogRef.current
    if (backdrop === null || dialog === null) return

    // 先记录打开前的焦点(此时焦点仍在触发按钮上),再把其余界面置为 inert 并把焦点移入面板
    const previouslyFocused = document.activeElement
    const unregister = registerModalLayer(backdrop)
    dialog.focus()

    const onKeyDown = (event: KeyboardEvent) => {
      // 叠加多个模态层时只有栈顶响应,避免下层抢先关闭
      if (!isTopModalLayer(backdrop) || event.defaultPrevented) return
      if (event.isComposing || event.keyCode === 229) return
      if (
        event.key === 'Escape' ||
        (event.key === '?' && !(event.target instanceof HTMLInputElement))
      ) {
        // 阻止传播:一是免得压在下面的界面自己的 Esc 监听(如画布「取消选中」)一并触发,
        // 二是再按一次 `?` 关闭时,同一个按键事件不会再被全局快捷键处理成「打开」
        event.preventDefault()
        event.stopPropagation()
        latestRef.current.onClose()
        return
      }
      if (event.key === 'Tab') moveFocusWithinDialog(event, dialog)
    }

    const onFocusIn = (event: FocusEvent) => {
      if (!isTopModalLayer(backdrop)) return
      const target = event.target
      if (target instanceof Node && dialog.contains(target)) return
      // 焦点被移到面板之外时立即拉回(不依赖浏览器对 inert 的实现)
      dialog.focus()
    }

    // 按键与焦点事件统一在 window 捕获阶段监听:焦点落回 body 时事件不会经过面板元素
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('focusin', onFocusIn, true)

    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('focusin', onFocusIn, true)
      // 先清除 inert 标记再归还焦点:inert 子树内的元素无法被聚焦
      unregister()
      // 打开前的焦点元素仍可用时归还给它;否则回到调用方指定的帮助入口按钮
      const fallback = latestRef.current.returnFocusTo?.() ?? null
      const target = canReceiveFocus(previouslyFocused) ? previouslyFocused : fallback
      if (canReceiveFocus(target)) target.focus({ preventScroll: true })
    }
  }, [])

  // 面板每次重渲染后重算 inert 标记,兜住打开期间才挂载的同层节点
  useLayoutEffect(() => {
    syncModalLayerInert()
  })

  return (
    <div
      ref={backdropRef}
      className="shortcuts-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        ref={dialogRef}
        className="shortcuts-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={`${titleId}-platform`}
        tabIndex={-1}
        data-testid="shortcuts-help-dialog"
        data-keyboard-platform={platform}
      >
        <div className="shortcuts-head">
          <h2 id={titleId}>键盘快捷键</h2>
          <button
            type="button"
            className="shortcuts-close"
            aria-label="关闭快捷键帮助"
            data-testid="shortcuts-help-close"
            onClick={onClose}
          >
            <CloseIcon size={16} />
          </button>
        </div>
        <p id={`${titleId}-platform`} className="shortcuts-platform-note">
          键位按 {keyboardPlatformName(platform)} 显示
        </p>
        <label className="shortcuts-search">
          <SearchIcon size={16} />
          <input
            type="search"
            data-testid="shortcuts-search"
            aria-label="搜索操作或快捷键"
            placeholder="搜索操作或快捷键，如「缩放」或 Shift"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <span role="status">{groups.reduce((total, g) => total + g.rows.length, 0)} 项</span>
        </label>
        {groups.length === 0 && <p>未找到快捷键，试试操作名称或单个按键。</p>}
        <div className="shortcuts-groups" data-full={groups.length === 3}>
          {groups.map((group) => (
            <section
              key={group.id}
              className="shortcuts-group"
              aria-labelledby={`${titleId}-${group.id}`}
              data-testid={`shortcuts-group-${group.id}`}
            >
              <h3 id={`${titleId}-${group.id}`}>{group.title}</h3>
              <table className="shortcuts-table">
                <thead>
                  <tr>
                    <th scope="col">操作</th>
                    <th scope="col">快捷键</th>
                  </tr>
                </thead>
                <tbody>
                  {group.rows.map((row) => (
                    <tr key={row.action}>
                      <th scope="row">{row.action}</th>
                      <td>
                        {row.keys.map((tokens, index) => (
                          <span key={tokens.join('+')} className="shortcut-key-slot">
                            {index > 0 && (
                              <span className="shortcut-key-sep" aria-hidden="true">
                                /
                              </span>
                            )}
                            <kbd className="shortcut-key">{formatShortcut(tokens, platform)}</kbd>
                          </span>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ))}
        </div>
      </div>
    </div>
  )
}
