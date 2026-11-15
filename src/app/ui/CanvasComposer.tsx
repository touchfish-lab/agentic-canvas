/** 编辑器底部 Agent 入口:提交后交给 feed 的 AgentPanel 同一套会话状态消费。 */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { AgentImage } from '../../shared/agent-runtime'
import {
  MAX_IMAGES,
  MAX_TOTAL_IMAGE_CHARS,
  imageFilesFromTransfer,
  readImageFile,
} from '../../agent/panel/images'
import { SendIcon, SparklesIcon } from './icons'

interface CanvasComposerProps {
  readonly onSubmit: (text: string, images: readonly AgentImage[]) => void
}

export function CanvasComposer({ onSubmit }: CanvasComposerProps) {
  const [value, setValue] = useState('')
  const [images, setImages] = useState<readonly AgentImage[]>([])
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const addImages = useCallback(
    async (files: readonly File[]) => {
      if (files.length === 0) return
      setError(null)
      const remaining = MAX_IMAGES - images.length
      if (remaining <= 0) return
      try {
        const next = await Promise.all(files.slice(0, remaining).map(readImageFile))
        const currentChars = images.reduce((sum, image) => sum + image.data.length, 0)
        const nextChars = next.reduce((sum, image) => sum + image.data.length, 0)
        if (currentChars + nextChars > MAX_TOTAL_IMAGE_CHARS) {
          setError('图片总大小过大,请减少图片数量或压缩后再试')
          return
        }
        setImages((current) => [...current, ...next].slice(0, MAX_IMAGES))
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
      }
    },
    [images],
  )

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const files = imageFilesFromTransfer(event.clipboardData)
      if (files.length === 0) return
      event.preventDefault()
      void addImages(files)
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [addImages])

  return (
    <form
      className="canvas-agent-composer"
      onSubmit={(event) => {
        event.preventDefault()
        const text = value.trim()
        if (text === '' && images.length === 0) return
        const attached = images
        onSubmit(text, attached)
        setValue('')
        setImages([])
        setError(null)
      }}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes('Files')) event.preventDefault()
      }}
      onDrop={(event) => {
        const files = imageFilesFromTransfer(event.dataTransfer)
        if (files.length === 0) return
        event.preventDefault()
        void addImages(files)
      }}
    >
      {images.length > 0 && (
        <div className="canvas-composer-images" aria-label="待发送图片">
          {images.map((image, index) => (
            <div className="canvas-composer-image-item" key={`${image.name ?? 'img'}-${index}`}>
              <img
                src={`data:${image.mediaType};base64,${image.data}`}
                alt={image.name ?? `附图 ${index + 1}`}
                className="canvas-composer-image"
              />
              <button
                type="button"
                className="canvas-composer-image-remove"
                aria-label={`移除图片 ${index + 1}`}
                onClick={() => setImages((current) => current.filter((_, i) => i !== index))}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}
      {error !== null && <div className="canvas-composer-error">{error}</div>}
      <div className="canvas-composer-row">
        <SparklesIcon size={15} />
        <input
          ref={inputRef}
          aria-label="画布指令输入"
          className="canvas-agent-input"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder="让 Agent 修改当前画布，或粘贴图片识别…"
          autoComplete="off"
        />
        <button
          type="button"
          className="canvas-composer-attach"
          aria-label="添加图片"
          title="添加图片（也支持粘贴/拖拽）"
          onClick={() => fileRef.current?.click()}
        >
          图片
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          multiple
          data-testid="canvas-image-input"
          style={{ display: 'none' }}
          onChange={(event) => {
            const files = [...(event.target.files ?? [])]
            event.target.value = ''
            void addImages(files)
          }}
        />
        <button
          type="submit"
          className="canvas-agent-send"
          aria-label="发送指令"
          disabled={value.trim() === '' && images.length === 0}
        >
          <SendIcon size={14} />
        </button>
      </div>
    </form>
  )
}
