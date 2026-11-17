import { describe, expect, it } from 'vitest'
import { displayImageSrc } from '../imageSrc'

describe('displayImageSrc', () => {
  it('远程 http(s) 走同源代理, data URL 保持原样', () => {
    expect(displayImageSrc('https://cdn.example.com/a.webp')).toBe(
      '/api/image?url=https%3A%2F%2Fcdn.example.com%2Fa.webp',
    )
    expect(displayImageSrc('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA')
    expect(displayImageSrc('/api/image?url=x')).toBe('/api/image?url=x')
  })
})
