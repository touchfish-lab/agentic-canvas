/**
 * 空白画布模板画廊（issue #296）。
 * 分类筛选 + 真实元素缩略图。套用仍走调用方的 handleUseTemplate。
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
  TEMPLATE_CATEGORY_LABEL,
  TEMPLATE_GALLERY,
  createTemplateElements,
  type TemplateCategory,
  type TemplateId,
} from '../templates'
import { TemplatePreview } from './TemplatePreview'

type GalleryFilter = 'all' | TemplateCategory

const FILTERS: readonly { readonly id: GalleryFilter; readonly label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'flow', label: TEMPLATE_CATEGORY_LABEL.flow },
  { id: 'architecture', label: TEMPLATE_CATEGORY_LABEL.architecture },
  { id: 'planning', label: TEMPLATE_CATEGORY_LABEL.planning },
  { id: 'compare', label: TEMPLATE_CATEGORY_LABEL.compare },
  { id: 'mindmap', label: TEMPLATE_CATEGORY_LABEL.mindmap },
]

export interface TemplateGalleryModalProps {
  readonly onClose: () => void
  readonly onUseTemplate: (templateId: TemplateId) => void
  readonly returnFocusTo?: () => HTMLElement | null
}

export function TemplateGalleryModal({
  onClose,
  onUseTemplate,
  returnFocusTo,
}: TemplateGalleryModalProps) {
  const [filter, setFilter] = useState<GalleryFilter>('all')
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

    const previouslyFocused = window.document.activeElement
    const unregister = registerModalLayer(backdrop)
    dialog.focus()

    const onKeyDown = (event: KeyboardEvent) => {
      if (!isTopModalLayer(backdrop) || event.defaultPrevented) return
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        latestRef.current.onClose()
        return
      }
      if (event.key === 'Tab') moveFocusWithinDialog(event, dialog)
    }

    const onFocusIn = (event: FocusEvent) => {
      if (!isTopModalLayer(backdrop)) return
      const focusTarget = event.target
      if (focusTarget instanceof Node && dialog.contains(focusTarget)) return
      dialog.focus()
    }

    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('focusin', onFocusIn, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('focusin', onFocusIn, true)
      unregister()
      const fallback = latestRef.current.returnFocusTo?.() ?? null
      const restoreTarget = canReceiveFocus(fallback) ? fallback : previouslyFocused
      if (canReceiveFocus(restoreTarget)) restoreTarget.focus({ preventScroll: true })
    }
  }, [])

  useLayoutEffect(() => {
    syncModalLayerInert()
  })

  const visible = TEMPLATE_GALLERY.filter((entry) => filter === 'all' || entry.category === filter)

  return (
    <div
      className="template-gallery-backdrop"
      ref={backdropRef}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        className="template-gallery"
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="template-gallery-title"
        tabIndex={-1}
        data-testid="template-gallery"
      >
        <header className="template-gallery-head">
          <div>
            <h2 id="template-gallery-title">从模板开始</h2>
            <p>选一个开局蓝图，套用后可以继续改。</p>
          </div>
          <button type="button" className="template-gallery-close" onClick={onClose}>
            关闭
          </button>
        </header>
        <div className="template-gallery-filters" role="radiogroup" aria-label="模板分类">
          {FILTERS.map((item, index) => (
            <button
              key={item.id}
              type="button"
              role="radio"
              aria-checked={filter === item.id}
              tabIndex={filter === item.id ? 0 : -1}
              onKeyDown={(event) => {
                const last = FILTERS.length - 1
                let next: number
                switch (event.key) {
                  case 'Home':
                    next = 0
                    break
                  case 'End':
                    next = last
                    break
                  case 'ArrowRight':
                  case 'ArrowDown':
                    next = index === last ? 0 : index + 1
                    break
                  case 'ArrowLeft':
                  case 'ArrowUp':
                    next = index === 0 ? last : index - 1
                    break
                  default:
                    return
                }
                event.preventDefault()
                event.stopPropagation()
                setFilter(FILTERS[next]!.id)
                const radios =
                  event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>(
                    '[role="radio"]',
                  )
                radios?.[next]?.focus()
              }}
              className={`template-gallery-filter${filter === item.id ? ' is-active' : ''}`}
              data-testid={`template-gallery-filter-${item.id}`}
              onClick={() => setFilter(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="template-gallery-grid">
          {visible.map((entry) => {
            const count = createTemplateElements(entry.id).length
            return (
              <article
                key={entry.id}
                className="gallery-card"
                data-testid={`template-gallery-card-${entry.id}`}
              >
                <TemplatePreview template={entry.id} />
                <div className="gallery-card-body">
                  <strong>{entry.title}</strong>
                  <span className="gallery-card-category">
                    {TEMPLATE_CATEGORY_LABEL[entry.category]}
                  </span>
                  <p>{entry.description}</p>
                  <span className="gallery-card-count">{count} 个元素</span>
                  <button
                    type="button"
                    className="gallery-card-use"
                    data-testid={`template-gallery-use-${entry.id}`}
                    onClick={() => onUseTemplate(entry.id)}
                  >
                    使用此模板
                  </button>
                </div>
              </article>
            )
          })}
        </div>
      </div>
    </div>
  )
}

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
      ? event.shiftKey
        ? tabbables.length - 1
        : 0
      : (activeIndex + (event.shiftKey ? -1 : 1) + tabbables.length) % tabbables.length
  tabbables[nextIndex]?.focus()
}
