/** 图片输入:只接受 provider 支持的 MIME,转换为 base64 image content block。 */

import type { AgentImage, AgentImageMediaType } from '../../shared/agent-runtime'

export const MAX_IMAGES = 4
export const MAX_IMAGE_BYTES = 1.5 * 1024 * 1024
/** 所有附件 base64 总长上限,避免一次 turn 直接超过 localStorage 配额。 */
export const MAX_TOTAL_IMAGE_CHARS = 3_500_000

const MEDIA_TYPES: readonly AgentImageMediaType[] = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]

function isMediaType(value: string): value is AgentImageMediaType {
  return (MEDIA_TYPES as readonly string[]).includes(value)
}

export function readImageFile(file: File): Promise<AgentImage> {
  return new Promise((resolve, reject) => {
    if (!isMediaType(file.type)) {
      reject(new Error('只支持 PNG / JPEG / WebP / GIF 图片'))
      return
    }
    if (file.size > MAX_IMAGE_BYTES) {
      reject(new Error('单张图片不能超过 1.5MB'))
      return
    }
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('图片读取失败'))
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : ''
      const comma = result.indexOf(',')
      if (comma < 0) {
        reject(new Error('图片读取失败'))
        return
      }
      resolve({
        mediaType: file.type as AgentImageMediaType,
        data: result.slice(comma + 1),
        ...(file.name === '' ? {} : { name: file.name }),
      })
    }
    reader.readAsDataURL(file)
  })
}

/** 从粘贴/拖拽事件中提取图片文件。 */
export function imageFilesFromTransfer(data: DataTransfer | null): File[] {
  if (data === null) return []
  const fromItems = [...data.items]
    .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
    .map((item) => item.getAsFile())
    .filter((file): file is File => file !== null)
  if (fromItems.length > 0) return fromItems
  return [...data.files].filter((file) => file.type.startsWith('image/'))
}
