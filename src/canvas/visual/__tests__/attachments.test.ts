import { describe, expect, it } from 'vitest'
import { formatImageContext } from '../attachments'

describe('local image context', () => {
  it('输出尺寸/亮度/主色/artDirection 并明确 heuristic 边界', () => {
    const text = formatImageContext([
      {
        index: 0,
        name: 'poster.png',
        analysis: {
          width: 1200,
          height: 1600,
          aspect: 0.75,
          brightness: 0.2,
          saturation: 0.3,
          palette: ['#050b16', '#d4af37'],
          heuristic: true,
        },
        artDirection: { composition: 'bottom', titleFill: 'gold' },
        rationale: ['aspect=0.75 → bottom'],
        ocr: {
          text: 'PGL MAJOR SINGAPORE 2026',
          lines: ['PGL MAJOR SINGAPORE 2026', 'BLG 3:1 T1'],
          confidence: 91,
        },
      },
    ])
    expect(text).toContain('1200x1600')
    expect(text).toContain('#d4af37')
    expect(text).toContain('"composition":"bottom"')
    expect(text).toContain('不是视觉模型')
    expect(text).toContain('OCR 文字: PGL MAJOR')
  })

  it('读取失败仍返回可读占位,不阻塞发送', () => {
    const text = formatImageContext([{ index: 0, name: 'bad.png', error: '图片读取超时' }])
    expect(text).toContain('无法读取')
    expect(text).toContain('图片读取超时')
  })
})
