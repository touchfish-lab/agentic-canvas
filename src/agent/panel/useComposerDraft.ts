import { createContext, useContext, useState } from 'react'
import type { AgentImage } from '../../shared/agent-runtime'
import type { CanvasSkill } from '../skills/catalog'

/** 同一画布的底栏、助手抽屉与全屏对话共享草稿。独立挂载时使用本地草稿。 */
function useLocalDraft() {
  const [input, setInput] = useState('')
  const [images, setImages] = useState<readonly AgentImage[]>([])
  const [activeSkill, setActiveSkill] = useState<CanvasSkill | null>(null)
  const [mentionedElementIds, setMentionedElementIds] = useState<readonly string[]>([])
  return {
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
