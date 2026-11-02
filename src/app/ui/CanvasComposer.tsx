/** 编辑器底部 Agent 入口:提交后交给 feed 的 AgentPanel 同一套会话状态消费。 */

import { useState } from 'react'
import { SendIcon, SparklesIcon } from './icons'

interface CanvasComposerProps {
  readonly onSubmit: (text: string) => void
}

export function CanvasComposer({ onSubmit }: CanvasComposerProps) {
  const [value, setValue] = useState('')

  return (
    <form
      className="canvas-agent-composer"
      onSubmit={(event) => {
        event.preventDefault()
        const text = value.trim()
        if (text === '') return
        onSubmit(text)
        setValue('')
      }}
    >
      <SparklesIcon size={15} />
      <input
        aria-label="画布指令输入"
        className="canvas-agent-input"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        placeholder="让 Agent 修改当前画布，例如：把这三步连成一条流程…"
        autoComplete="off"
      />
      <button
        type="submit"
        className="canvas-agent-send"
        aria-label="发送指令"
        disabled={value.trim() === ''}
      >
        <SendIcon size={14} />
      </button>
    </form>
  )
}
