import { createContext, useLayoutEffect, useRef, useContext, useMemo, useState } from 'react'
import type { AgentImage } from '../../shared/agent-runtime'
import type { CanvasSkill } from '../skills/catalog'

/** 同一画布的底栏、助手抽屉与全屏对话共享草稿。独立挂载时使用本地草稿。 */
function useLocalDraft() {
  const [input, setInput] = useState('')
  const [images, setImages] = useState<readonly AgentImage[]>([])
  const [activeSkill, setActiveSkill] = useState<CanvasSkill | null>(null)
  const [mentionedElementIds, setMentionedElementIds] = useState<readonly string[]>([])
  return useMemo(
    () => ({
      input,
      setInput,
      images,
      setImages,
      activeSkill,
      setActiveSkill,
      mentionedElementIds,
      setMentionedElementIds,
    }),
    [
      input,
      setInput,
      images,
      setImages,
      activeSkill,
      setActiveSkill,
      mentionedElementIds,
      setMentionedElementIds,
    ],
  )
}

export const ComposerDraftContext = createContext<ReturnType<typeof useLocalDraft> | null>(null)

export function useComposerDraft() {
  const shared = useContext(ComposerDraftContext)
  const local = useLocalDraft()
  return shared ?? local
}

function resizeInput(node: HTMLTextAreaElement) {
  node.style.height = 'auto'
  if (node.value) node.style.height = node.scrollHeight + 'px'
  // 空输入时 placeholder 在窄宽下可能折行撑大 scrollHeight，保持 hidden 消除多余微型滚动条
  node.style.overflowY = node.value && node.scrollHeight > node.clientHeight ? 'auto' : 'hidden'
}

/** 让软换行也能撑高输入框，保留 CSS 对破冰卡、手动展开和最大高度的约束。 */
export function useComposerInput(input: string, collapsed = false, expanded = false) {
  const composerInputRef = useRef<HTMLTextAreaElement>(null)
  const [selection, setSelection] = useState<{ value: string; caret: number } | null>(null)
  const restoreRef = useRef<number | null>(null)
  useLayoutEffect(() => {
    const el = composerInputRef.current
    if (!el) return
    resizeInput(el)
    if (restoreRef.current !== null) {
      el.setSelectionRange(restoreRef.current, restoreRef.current)
      restoreRef.current = null
    }
  }, [input, collapsed, expanded])
  useLayoutEffect(() => {
    const el = composerInputRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    let width = el.clientWidth
    const observer = new ResizeObserver(() => {
      if (width === el.clientWidth) return
      width = el.clientWidth
      resizeInput(el)
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [collapsed])
  return {
    composerInputRef,
    caret: selection?.value === input ? selection.caret : input.length,
    setSelection,
    restoreRef,
  }
}
