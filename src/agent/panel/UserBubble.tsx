import { useState } from 'react'
export function UserBubble({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const lines = text.split('\n')
  // 最后一个换行符结束当前行，额外的空白行才应增加计数。
  const lineCount = text.endsWith('\n') ? lines.length - 1 : lines.length
  const long = lineCount > 10 || text.length > 600
  return (
    <div className="user-bubble">
      {long && !open ? lines.slice(0, 6).join('\n').slice(0, 600) + '…' : text}
      {long && (
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? '收起' : `展开全部（共 ${lineCount} 行）`}
        </button>
      )}
    </div>
  )
}
