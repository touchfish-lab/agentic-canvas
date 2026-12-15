import { useState } from 'react'
export function UserBubble({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const lines = text.split('\n'),
    long = lines.length > 10 || text.length > 600
  return (
    <div className="user-bubble">
      {long && !open ? lines.slice(0, 6).join('\n').slice(0, 600) + '…' : text}
      {long && (
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? '收起' : `展开全部（共 ${lines.length} 行）`}
        </button>
      )}
    </div>
  )
}
