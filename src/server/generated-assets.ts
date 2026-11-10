/** 生成图资产:只落盘服务端,画布存同源 URL,避免 data URL 撑爆 localStorage。 */

import { createReadStream } from 'node:fs'
import { mkdir, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createId } from '../shared/id.js'

const MIME_EXT: Readonly<Record<string, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
}
const EXT_MIME = Object.fromEntries(Object.entries(MIME_EXT).map(([mime, ext]) => [ext, mime]))

export const GENERATED_ASSET_PREFIX = '/api/generated/'
const MAX_BYTES = 12 * 1024 * 1024

function assetDir(): string {
  return process.env.GENERATED_ASSET_DIR ?? '.data/generated'
}

export async function saveGeneratedAsset(
  bytes: Uint8Array,
  contentType: string,
): Promise<{ id: string; url: string }> {
  const ext = MIME_EXT[contentType]
  if (ext === undefined) throw new Error(`不支持的生成图类型: ${contentType}`)
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_BYTES) throw new Error('生成图大小超出限制')
  const id = createId('img')
  const dir = assetDir()
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, `${id}.${ext}`), bytes)
  return { id, url: `${GENERATED_ASSET_PREFIX}${id}.${ext}` }
}

export async function openGeneratedAsset(
  fileName: string,
): Promise<{ stream: NodeJS.ReadableStream; contentType: string } | null> {
  if (!/^[a-zA-Z0-9_-]+\.[a-z]+$/.test(fileName)) return null
  const ext = fileName.slice(fileName.lastIndexOf('.') + 1)
  const contentType = EXT_MIME[ext]
  if (contentType === undefined) return null
  try {
    const info = await stat(join(assetDir(), fileName))
    if (!info.isFile()) return null
    return { stream: createReadStream(join(assetDir(), fileName)), contentType }
  } catch {
    return null
  }
}
