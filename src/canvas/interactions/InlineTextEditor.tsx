/**
 * 画布行内文本编辑器(任务 6.3)
 *
 * 双击画布空白处后出现的输入框, 承接「双击并输入文本」创建路径:
 * Enter 或失焦提交非空文本, Escape 取消。就地编辑已有元素属 M2。
 *
 * 编辑态配色(issue #164):底色取画布纸面色、文字取主题默认墨色(来自 canvasTheme),
 * 深色主题下不再突兀变成白底深字;未传主题时回落到默认浅色画布主题,与此前一致。
 */

import { useLayoutEffect, useEffect, useRef, type KeyboardEvent } from 'react'
import type { Point } from '../../shared/element'
import { DEFAULT_CANVAS_VISUAL_THEME, type CanvasVisualTheme } from '../renderer/theme'
import { placeholderColorFor } from './placeholderColor'

export interface InlineTextEditorProps {
  /** 编辑器出现的画布逻辑坐标 */
  readonly point: Point
  /** 编辑已有元素时的初始文本 */
  readonly initialValue?: string
  /** 编辑已有元素时的宽度 */
  readonly width?: number
  /** 编辑已有元素时的高度 */
  readonly height?: number
  readonly align?: 'left' | 'center' | 'right'
  readonly fontSize?: number
  readonly fontFamily?: string
  readonly fontWeight?: string | number
  /** 编辑态文字色;缺省时取 `canvasTheme.textColor` */
  readonly color?: string
  /** 画布视觉主题,决定编辑态底色与默认文字色;缺省为默认浅色画布主题 */
  readonly canvasTheme?: CanvasVisualTheme
  /** 是否允许提交空字符串(用于清空图形或连线已有标签;新建文本时默认不允许) */
  readonly allowEmpty?: boolean
  /** 区分刚打开的空编辑器和用户主动清空的草稿。 */
  readonly onDraftChange?: (text: string) => void
  /** 提交文本 */
  readonly onCommit: (text: string) => void
  /** 取消编辑 */
  readonly onCancel: () => void
}

export function InlineTextEditor({
  point,
  initialValue = '',
  width = 200,
  height,
  align = 'left',
  fontSize = 14,
  fontFamily = 'inherit',
  fontWeight,
  color,
  canvasTheme = DEFAULT_CANVAS_VISUAL_THEME,
  allowEmpty = false,
  onDraftChange,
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
    if (commitText === null) {
      onCancel()
      return
    }
    const trimmed = commitText.trim()
    if (trimmed || allowEmpty) {
      onCommit(trimmed)
    } else {
      onCancel()
    }
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // 输入法组合中的回车是选词,不是提交
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
    if (event.key === 'Escape') {
      finish(null)
      return
    }
    // Enter 提交;Shift+Enter 保留换行,便于编辑多行标签
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      finish(event.currentTarget.value)
    }
  }

  const resolvedHeight = height ?? 42
  // 编辑态底色跟随画布纸面, 文字默认取主题墨色; 调用方显式指定 color 时仍以调用方为准
  const editorBackground = canvasTheme.background
  const editorColor = color ?? canvasTheme.textColor
  // 占位提示色(issue #148): 浏览器默认的灰色在浅色 / 深色纸面上都不到 4.5:1, 按主题现算一个达标的
  const placeholderColor = placeholderColorFor(editorColor, editorBackground)
  const editorRef = useRef<HTMLTextAreaElement>(null)
  const resizeEditor = (editor: HTMLTextAreaElement) => {
    // 先去掉垂直留白测量实际折行，再扣除边框居中。
    editor.style.height = '0px'
    editor.style.paddingBlock = '0px'
    const contentHeight = editor.scrollHeight || fontSize * 1.35
    const padding = height === undefined ? 6 : Math.max(0, (resolvedHeight - 4 - contentHeight) / 2)
    editor.style.paddingBlock = padding + 'px'
    editor.style.height = Math.max(resolvedHeight, contentHeight + padding * 2 + 4) + 'px'
  }
  useLayoutEffect(() => {
    if (editorRef.current) resizeEditor(editorRef.current)
  })

  return (
    <textarea
      ref={editorRef}
      onInput={(event) => resizeEditor(event.currentTarget)}
      onChange={(event) => onDraftChange?.(event.currentTarget.value)}
      data-testid="inline-text-editor"
      className="inline-text-editor"
      autoFocus
      defaultValue={initialValue}
      placeholder="输入文本, Enter 确认"
      onFocus={(event) => {
        // 编辑已有文本时光标置尾;全选会让第一次输入直接覆盖原文
        const { currentTarget } = event
        const end = currentTarget.value.length
        currentTarget.setSelectionRange(end, end)
      }}
      onKeyDown={handleKeyDown}
      onBlur={(event) => finish(event.currentTarget.value)}
      style={{
        position: 'absolute',
        left: point.x,
        top: point.y,
        width,
        height: resolvedHeight,
        boxSizing: 'border-box',
        padding: '0 6px',
        resize: 'none',
        overflow: 'hidden',
        fontSize,
        fontFamily,
        fontWeight,
        color: editorColor,
        lineHeight: 1.35,
        textAlign: align,
        border: '2px solid #2563eb',
        borderRadius: 8,
        outline: 'none',
        backgroundColor: editorBackground,
        boxShadow: '0 6px 18px rgba(37, 99, 235, 0.22)',
        // 供 `::placeholder` 消费(伪元素不能写行内样式)
        ['--inline-editor-placeholder' as string]: placeholderColor,
      }}
    />
  )
}
