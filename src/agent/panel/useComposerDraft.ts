import { useCallback, createContext, useLayoutEffect, useRef, useContext, useState } from 'react'
import {
  appendReference,
  REFERENCE_LIMIT_HINT,
  REFERENCE_MAX_BYTES,
  REFERENCE_MAX_CHARS,
} from '../referenceAttachment'
import type { AgentImage } from '../../shared/agent-runtime'
import type { CanvasSkill } from '../skills/catalog'

interface AttachmentDraft {
  file: { name: string; text: string } | null
  error: string
  reading: boolean
}

const emptyAttachment: AttachmentDraft = { file: null, error: '', reading: false }

function useAttachmentDraft() {
  const version = useRef(0)
  const [attachmentState, renderAttachment] = useState(emptyAttachment)
  // 两个入口常在同一事件内交接，立即更新引用，避免重绘前重复消费旧附件。
  const current = useRef(emptyAttachment)
  const setAttachmentState = useCallback((state: AttachmentDraft) => {
    current.current = state
    renderAttachment(state)
  }, [])
  const setError = (message: string) => setAttachmentState({ ...emptyAttachment, error: message })
  const clear = useCallback(() => {
    version.current++
    setAttachmentState(emptyAttachment)
  }, [setAttachmentState])
  const preparePrompt = useCallback(
    (prompt: string) => {
      const { file, reading, error } = current.current
      if (reading) return null
      const token = version.current
      return {
        text: file ? appendReference(prompt, file) : prompt,
        consume() {
          if (version.current === token && (file || error)) clear()
        },
      }
    },
    [clear],
  )
  async function read(f: File) {
    const token = ++version.current
    if (
      !/\.(?:[jt]sx?|py|go|rs|java|md|txt|json|ya?ml|sql|css|html|csv|c|cpp|sh)$/i.test(f.name) ||
      f.size > REFERENCE_MAX_BYTES
    ) {
      setError('请选择代码或文本文件，' + REFERENCE_LIMIT_HINT)
      return
    }
    setAttachmentState({ file: null, error: '', reading: true })
    try {
      const text = await f.text()
      if (token !== version.current) return
      if (!text.trim() || text.includes('\0')) {
        setError('请使用非空纯文本文件')
        return
      }
      if (text.length > REFERENCE_MAX_CHARS && Array.from(text).length > REFERENCE_MAX_CHARS) {
        setError(REFERENCE_LIMIT_HINT)
        return
      }
      setAttachmentState({ file: { name: f.name, text }, error: '', reading: false })
    } catch {
      if (token === version.current) setError('无法读取文本文件')
    }
  }
  return { ...attachmentState, clear, read, preparePrompt }
}

/** 同一画布的底栏、助手抽屉与全屏对话共享草稿。独立挂载时使用本地草稿。 */
function useLocalDraft() {
  const textAttachment = useAttachmentDraft()
  const [input, setInput] = useState('')
  const [images, setImages] = useState<readonly AgentImage[]>([])
  const [activeSkill, setActiveSkill] = useState<CanvasSkill | null>(null)
  const [mentionedElementIds, setMentionedElementIds] = useState<readonly string[]>([])
  const { preparePrompt } = textAttachment
  // 本地读图与上下文构建可能被打断。开始新轮次时只清理实际提交的版本。
  const prepareSubmission = useCallback(
    (prompt: string) => {
      const prepared = preparePrompt(prompt)
      if (!prepared) return null
      return {
        text: prepared.text,
        consume() {
          prepared.consume()
          setInput((value) => (value === input ? '' : value))
          setImages((value) => (value === images ? [] : value))
          setActiveSkill((value) => (value === activeSkill ? null : value))
          setMentionedElementIds((value) => (value === mentionedElementIds ? [] : value))
        },
      }
    },
    [preparePrompt, input, images, activeSkill, mentionedElementIds],
  )
  return {
    textAttachment,
    prepareSubmission,
    input,
    setInput,
    images,
    setImages,
    activeSkill,
    setActiveSkill,
    mentionedElementIds,
    setMentionedElementIds,
  }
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
