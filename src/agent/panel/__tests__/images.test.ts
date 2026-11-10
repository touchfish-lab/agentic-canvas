import { describe, expect, it } from 'vitest'
import { MAX_IMAGE_BYTES, imageFilesFromTransfer, readImageFile } from '../images'

describe('图片附件限制', () => {
  it('拒绝非白名单 MIME 和超大图片', async () => {
    await expect(
      readImageFile(new File(['x'], 'a.svg', { type: 'image/svg+xml' })),
    ).rejects.toThrow('只支持')
    const huge = new File([new Uint8Array(MAX_IMAGE_BYTES + 1)], 'huge.png', { type: 'image/png' })
    await expect(readImageFile(huge)).rejects.toThrow('1.5MB')
  })

  it('从 DataTransfer 的 items/files 提取图片', () => {
    const file = new File(['x'], 'a.png', { type: 'image/png' })
    const data = {
      items: [{ kind: 'file', type: 'image/png', getAsFile: () => file }],
      files: [file],
    } as unknown as DataTransfer
    expect(imageFilesFromTransfer(data)).toEqual([file])
    expect(imageFilesFromTransfer(null)).toEqual([])
  })
})
