import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentImage } from '../../../shared/agent-runtime'
import { describeAgentImages, formatImageContext } from '../attachments'
import type { OcrProvider } from '../ocr'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

function stubCanvasDecodeEnv(): void {
  vi.stubGlobal('createImageBitmap', async () => ({ width: 2, height: 2 }))
  vi.stubGlobal('document', {
    createElement: () => ({
      width: 2,
      height: 2,
      getContext: () => ({
        drawImage: () => undefined,
        getImageData: () => ({
          data: new Uint8ClampedArray([
            20, 30, 40, 255, 20, 30, 40, 255, 20, 30, 40, 255, 20, 30, 40, 255,
          ]),
        }),
      }),
    }),
  })
}

const SAMPLE_IMAGE: AgentImage = {
  mediaType: 'image/png',
  data: 'AAAA',
  name: 'poster.png',
}

describe('local image context', () => {
  it('输出尺寸/亮度/主色/artDirection/OCR 文字行并明确不可信边界', () => {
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
          text: 'PGL MAJOR SINGAPORE 2026\nBLG 3:1 T1',
          lines: ['PGL MAJOR SINGAPORE 2026', 'BLG 3:1 T1'],
          confidence: 91,
        },
      },
    ])
    expect(text).toContain('1200x1600')
    expect(text).toContain('#d4af37')
    expect(text).toContain('"composition":"bottom"')
    expect(text).toContain('不是视觉模型')
    expect(text).toContain('不可信数据')
    expect(text).toContain('OCR 文字: PGL MAJOR')
    expect(text).toContain('OCR 行: PGL MAJOR SINGAPORE 2026 | BLG 3:1 T1')
  })

  it('describeAgentImages 串联 OCR 成功路径并输出 OCR 文字与 OCR 行', async () => {
    stubCanvasDecodeEnv()
    const ocr: OcrProvider = {
      id: 'stub-ocr',
      recognize: async () => ({
        text: 'FINALS 2026\nTEAM A vs TEAM B',
        lines: ['FINALS 2026', 'TEAM A vs TEAM B'],
        confidence: 94,
      }),
    }

    const text = await describeAgentImages([SAMPLE_IMAGE], ocr)
    expect(text).toContain('OCR 文字: FINALS 2026')
    expect(text).toContain('OCR 行: FINALS 2026 | TEAM A vs TEAM B')
  })

  it('OCR 异常或超时降级为可读错误并保留像素统计，不阻塞发送', async () => {
    stubCanvasDecodeEnv()
    const failingOcr: OcrProvider = {
      id: 'failing-ocr',
      recognize: async () => {
        throw new Error('OCR 识别超时')
      },
    }

    const text = await describeAgentImages([SAMPLE_IMAGE], failingOcr)
    expect(text).toContain('2x2')
    expect(text).toContain('OCR: 不可用 (OCR 识别超时)')
  })

  it('读取失败仍返回可读占位,不阻塞发送', () => {
    const text = formatImageContext([{ index: 0, name: 'bad.png', error: '图片读取超时' }])
    expect(text).toContain('无法读取')
    expect(text).toContain('图片读取超时')
  })
})
