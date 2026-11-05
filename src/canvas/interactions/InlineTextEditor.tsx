/**
 * 画布行内文本编辑器(任务 6.3)
 *
 * 双击画布空白处后出现的输入框, 承接「双击并输入文本」创建路径:
 * Enter 或失焦提交非空文本, Escape 取消。就地编辑已有元素属 M2。
 */

import { useEffect, useRef, type KeyboardEvent } from 'react'
import type { Point } from '../../shared/element'

export interface InlineTextEditorProps {
  /** 编辑器出现的画布逻辑坐标 */
  readonly point: Point
  /** 编辑已有元素时的初始文本 */
  readonly initialValue?: string
  /** 编辑已有元素时的宽度 */
  readonly width?: number
  /** 编辑已有元素时的高度 */
  readonly height?: number
  /** 提交非空文本 */
  readonly onCommit: (text: string) => void
  /** 取消编辑 */
  readonly onCancel: () => void
}

export function InlineTextEditor({
  point,
  initialValue = '',
  width = 200,
  height,
  onCommit,
  onCancel,
}: InlineTextEditorProps) {
  // 已结束标记: Enter 提交后组件卸载会触发 blur, 防止重复回调
  const finished = useRef(false)

  useEffect(() => {
    finished.current = false
  }, [])

  const finish = (commitText: string | null) => {
    if (finished.current) {
      return
    }
    finished.current = true
    const trimmed = commitText?.trim()
    if (trimmed) {
      onCommit(trimmed)
    } else {
      onCancel()
    }
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      finish(event.currentTarget.value)
    } else if (event.key === 'Escape') {
      finish(null)
    }
  }

  return (
    <input
      data-testid="inline-text-editor"
      autoFocus
      defaultValue={initialValue}
      placeholder="输入文本, Enter 确认"
      onKeyDown={handleKeyDown}
      onBlur={(event) => finish(event.currentTarget.value)}
      style={{
        position: 'absolute',
        left: point.x,
        top: point.y,
        width,
        height,
        padding: '4px 8px',
        fontSize: 14,
        border: '2px solid #2563eb',
        borderRadius: 4,
        outline: 'none',
        background: '#ffffff',
        boxShadow: '0 2px 8px rgba(37, 99, 235, 0.25)',
      }}
    />
  )
}
