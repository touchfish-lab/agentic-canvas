/**
 * 快捷键帮助面板(issue #157)：基于 Radix Dialog + Kbd + modalGuard。
 */

import { useLayoutEffect, useRef, useState } from 'react'
import { Button } from '@components/ui/button'
import { Dialog, DialogBackdrop, DialogContent, DialogTitle } from '@components/ui/dialog'
import { Kbd } from '@components/ui/kbd'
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
  readonly titleId: string
  readonly onClose: () => void
  readonly returnFocusTo?: () => HTMLElement | null
  readonly platform?: KeyboardPlatform
}

function moveFocusWithinDialog(event: KeyboardEvent, dialog: HTMLDivElement): void {
  const tabbables = getTabbableElements(dialog)
  event.preventDefault()
  event.stopPropagation()
  if (tabbables.length === 0) {
    dialog.focus()
    return
  }
  const activeIndex = tabbables.findIndex((element) => element === document.activeElement)
  const nextIndex =
    activeIndex < 0
      ? event.shiftKey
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
  const latestRef = useRef({ onClose, returnFocusTo })
  useLayoutEffect(() => {
    latestRef.current = { onClose, returnFocusTo }
  })

  useLayoutEffect(() => {
    const backdrop = backdropRef.current
    const dialog = dialogRef.current
    if (backdrop === null || dialog === null) return

    const previouslyFocused = document.activeElement
    const unregister = registerModalLayer(backdrop)
    dialog.focus()

    const onKeyDown = (event: KeyboardEvent) => {
      if (!isTopModalLayer(backdrop) || event.defaultPrevented) return
      if (event.isComposing || event.keyCode === 229) return
      if (
        event.key === 'Escape' ||
        (event.key === '?' && !(event.target instanceof HTMLInputElement))
      ) {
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
      dialog.focus()
    }

    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('focusin', onFocusIn, true)

    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('focusin', onFocusIn, true)
      unregister()
      const fallback = latestRef.current.returnFocusTo?.() ?? null
      const target = canReceiveFocus(previouslyFocused) ? previouslyFocused : fallback
      if (canReceiveFocus(target)) target.focus({ preventScroll: true })
    }
  }, [])

  useLayoutEffect(() => {
    syncModalLayerInert()
  })

  return (
    <Dialog open modal={false} onOpenChange={(open) => !open && onClose()}>
      <DialogBackdrop
        unstyled
        ref={backdropRef}
        className="shortcuts-backdrop"
        onBackdropClick={onClose}
      >
        <DialogContent
          unstyled
          ref={dialogRef}
          className="shortcuts-dialog"
          aria-labelledby={titleId}
          aria-describedby={`${titleId}-platform`}
          tabIndex={-1}
          data-testid="shortcuts-help-dialog"
          data-keyboard-platform={platform}
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onEscapeKeyDown={(event) => event.preventDefault()}
          onPointerDownOutside={(event) => event.preventDefault()}
          onFocusOutside={(event) => event.preventDefault()}
          onInteractOutside={(event) => event.preventDefault()}
        >
          <div className="shortcuts-head">
            <DialogTitle unstyled id={titleId}>
              键盘快捷键
            </DialogTitle>
            <Button
              unstyled
              type="button"
              className="shortcuts-close"
              aria-label="关闭快捷键帮助"
              data-testid="shortcuts-help-close"
              onClick={onClose}
            >
              <CloseIcon size={15} />
            </Button>
          </div>
          <p id={`${titleId}-platform`} className="shortcuts-platform-note">
            键位按 {keyboardPlatformName(platform)} 显示
          </p>
          <label className="shortcuts-search">
            <SearchIcon size={15} />
            <input
              type="search"
              data-testid="shortcuts-search"
              aria-label="搜索操作或快捷键"
              placeholder="搜索操作或快捷键，如「缩放」或 Shift"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <span role="status" className="tabular-nums">
              {groups.reduce((total, g) => total + g.rows.length, 0)} 项
            </span>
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
                              <Kbd unstyled className="shortcut-key">
                                {formatShortcut(tokens, platform)}
                              </Kbd>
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
        </DialogContent>
      </DialogBackdrop>
    </Dialog>
  )
}
