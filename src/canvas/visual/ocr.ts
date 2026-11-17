/**
 * 可选本地 OCR provider。动态加载 tesseract.js,不阻塞主 bundle。
 * OCR 是专用引擎,不是 VLM;只负责把图片文字转成文本。
 */

import type { AgentImage } from '../../shared/agent-runtime'

export interface OcrResult {
  readonly text: string
  readonly lines: readonly string[]
  readonly confidence?: number
}

export interface OcrProvider {
  readonly id: string
  recognize(image: AgentImage): Promise<OcrResult>
}

const OCR_TIMEOUT_MS = 20_000

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('OCR 超时')), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

export class TesseractOcrProvider implements OcrProvider {
  readonly id = 'tesseract-ocr'
  private workerPromise: Promise<{
    recognize: (
      image: string,
    ) => Promise<{ data: { text?: unknown; lines?: { text?: unknown }[]; confidence?: unknown } }>
    terminate: () => Promise<unknown>
  }> | null = null

  private async worker() {
    if (this.workerPromise === null) {
      this.workerPromise = (async () => {
        const module = await import('tesseract.js')
        const lang = import.meta.env.VITE_AGENT_OCR_LANG || 'eng+chi_sim'
        return (await module.createWorker(lang, 1, { logger: () => undefined })) as unknown as {
          recognize: (image: string) => Promise<{
            data: { text?: unknown; lines?: { text?: unknown }[]; confidence?: unknown }
          }>
          terminate: () => Promise<unknown>
        }
      })()
    }
    return this.workerPromise
  }

  async recognize(image: AgentImage): Promise<OcrResult> {
    const worker = await this.worker()
    const dataUrl = `data:${image.mediaType};base64,${image.data}`
    const result = await withTimeout(worker.recognize(dataUrl), OCR_TIMEOUT_MS)
    const text = typeof result.data.text === 'string' ? result.data.text.trim() : ''
    const lines = (result.data.lines ?? [])
      .map((line) => (typeof line.text === 'string' ? line.text.trim() : ''))
      .filter((line) => line !== '')
    return {
      text,
      lines,
      ...(typeof result.data.confidence === 'number' ? { confidence: result.data.confidence } : {}),
    }
  }
}

export function createOcrProvider(): OcrProvider | null {
  if (import.meta.env.VITE_AGENT_OCR === 'off') return null
  return new TesseractOcrProvider()
}
