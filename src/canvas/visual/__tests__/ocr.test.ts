import type Tesseract from 'tesseract.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentImage } from '../../../shared/agent-runtime'
import {
  TesseractOcrProvider,
  createOcrProvider,
  disposeSharedOcrProvider,
  extractLinesFromBlocks,
  getSharedOcrProvider,
  type OcrWorkerLike,
} from '../ocr'

const SAMPLE_IMAGE: AgentImage = {
  mediaType: 'image/png',
  data: 'AAAA',
  name: 'sample.png',
}

function makeBlocks(linesList: readonly (readonly string[])[]): Tesseract.Block[] {
  return [
    {
      paragraphs: linesList.map((texts) => ({
        lines: texts.map((text) => ({ text }) as Tesseract.Line),
      })),
    } as Tesseract.Block,
  ]
}

function makePage(
  text: string,
  blocks: Tesseract.Block[] | null,
  confidence?: number,
): Tesseract.Page {
  return {
    text,
    blocks,
    confidence: confidence as number,
  } as Tesseract.Page
}

afterEach(async () => {
  vi.unstubAllEnvs()
  await disposeSharedOcrProvider()
})

describe('TesseractOcrProvider 与环境开关', () => {
  it('VITE_AGENT_OCR=off 时 createOcrProvider 与 getSharedOcrProvider 返回 null', () => {
    vi.stubEnv('VITE_AGENT_OCR', 'off')
    expect(createOcrProvider()).toBeNull()
    expect(getSharedOcrProvider()).toBeNull()
  })

  it('开启 blocks 输出选项并从 blocks 提取去空白行列表，同时正确映射 confidence', async () => {
    const calls: {
      dataUrl: unknown
      output: unknown
    }[] = []
    const worker: OcrWorkerLike = {
      recognize: async (image, _options, output) => {
        calls.push({ dataUrl: image, output })
        return {
          jobId: 'job-1',
          data: makePage(
            '  第一行标题\n   \n第二行正文  ',
            makeBlocks([['  第一行标题  ', '   ', ''], ['  第二行正文  ']]),
            88.5,
          ),
        }
      },
      terminate: async () => ({ jobId: 't1', data: null }),
    }
    const provider = new TesseractOcrProvider({
      createWorker: async () => worker,
    })

    const result = await provider.recognize(SAMPLE_IMAGE)

    expect(calls).toHaveLength(1)
    expect(calls[0]?.dataUrl).toBe('data:image/png;base64,AAAA')
    expect(calls[0]?.output).toEqual({ text: true, blocks: true })
    expect(result).toEqual({
      text: '第一行标题\n   \n第二行正文',
      lines: ['第一行标题', '第二行正文'],
      confidence: 88.5,
    })

    await provider.dispose()
  })

  it('空文本与仅包含空格的 blocks 返回空结果，缺少 confidence 时省略该字段', async () => {
    const worker: OcrWorkerLike = {
      recognize: async () => ({
        jobId: 'job-2',
        data: makePage('   \n  ', makeBlocks([['   ', '\t']]), undefined),
      }),
      terminate: async () => ({ jobId: 't2', data: null }),
    }
    const provider = new TesseractOcrProvider({
      createWorker: async () => worker,
    })

    const result = await provider.recognize(SAMPLE_IMAGE)

    expect(result).toEqual({ text: '', lines: [] })
    expect('confidence' in result).toBe(false)
    expect(extractLinesFromBlocks(null)).toEqual([])

    await provider.dispose()
  })

  it('读取自托管路径环境变量并复用同一 Worker 实例', async () => {
    vi.stubEnv('VITE_AGENT_OCR_LANG', 'eng')
    vi.stubEnv('VITE_AGENT_OCR_WORKER_PATH', '/vendor/tesseract/worker.min.js')
    vi.stubEnv('VITE_AGENT_OCR_LANG_PATH', '/vendor/tessdata')
    vi.stubEnv('VITE_AGENT_OCR_CORE_PATH', '/vendor/tesseract-core')

    const created: { lang: string; options: unknown }[] = []
    let terminated = 0
    const worker: OcrWorkerLike = {
      recognize: async () => ({
        jobId: 'job-3',
        data: makePage('OK', makeBlocks([['OK']]), 95),
      }),
      terminate: async () => {
        terminated += 1
        return { jobId: 't3', data: null }
      },
    }

    const provider = new TesseractOcrProvider({
      createWorker: async (lang, _oem, options) => {
        created.push({ lang, options })
        return worker
      },
    })

    await provider.recognize(SAMPLE_IMAGE)
    await provider.recognize(SAMPLE_IMAGE)

    expect(created).toHaveLength(1)
    expect(created[0]?.lang).toBe('eng')
    expect(created[0]?.options).toMatchObject({
      workerPath: '/vendor/tesseract/worker.min.js',
      langPath: '/vendor/tessdata',
      corePath: '/vendor/tesseract-core',
    })

    await provider.dispose()
    expect(terminated).toBe(1)
  })

  it('单次识别超时后自动调用 terminate 释放异常 Worker，后续调用可重建恢复', async () => {
    let seq = 0
    const terminatedIds: number[] = []
    const provider = new TesseractOcrProvider({
      recognizeTimeoutMs: 25,
      createWorker: async () => {
        seq += 1
        const workerId = seq
        return {
          recognize: async () => {
            if (workerId === 1) {
              return await new Promise<never>(() => undefined)
            }
            return {
              jobId: 'job-ok',
              data: makePage('RECOVERED', makeBlocks([['RECOVERED']]), 90),
            }
          },
          terminate: async () => {
            terminatedIds.push(workerId)
            return { jobId: `term-${workerId}`, data: null }
          },
        }
      },
    })

    await expect(provider.recognize(SAMPLE_IMAGE)).rejects.toThrow('OCR 识别超时')
    expect(terminatedIds).toEqual([1])

    const second = await provider.recognize(SAMPLE_IMAGE)
    expect(second).toEqual({
      text: 'RECOVERED',
      lines: ['RECOVERED'],
      confidence: 90,
    })

    await provider.dispose()
    expect(terminatedIds).toEqual([1, 2])
  })

  it('初始化超时后清理缓存并销毁迟到的 Worker', async () => {
    let lateTerminated = false
    let attempt = 0
    const provider = new TesseractOcrProvider({
      initTimeoutMs: 25,
      createWorker: async () => {
        attempt += 1
        if (attempt === 1) {
          return await new Promise<OcrWorkerLike>((resolve) => {
            setTimeout(() => {
              resolve({
                recognize: async () => ({ jobId: 'late', data: makePage('', null, 0) }),
                terminate: async () => {
                  lateTerminated = true
                  return { jobId: 'late-term', data: null }
                },
              })
            }, 40)
          })
        }
        return {
          recognize: async () => ({
            jobId: 'ok',
            data: makePage('READY', makeBlocks([['READY']]), 92),
          }),
          terminate: async () => ({ jobId: 'ok-term', data: null }),
        }
      },
    })

    await expect(provider.recognize(SAMPLE_IMAGE)).rejects.toThrow('OCR 初始化超时')
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(lateTerminated).toBe(true)

    const result = await provider.recognize(SAMPLE_IMAGE)
    expect(result.text).toBe('READY')
    await provider.dispose()
  })

  it('getSharedOcrProvider 复用共享单例并在设置变更或关闭时清理旧实例', async () => {
    vi.stubEnv('VITE_AGENT_OCR_LANG', 'eng')
    const first = getSharedOcrProvider()
    const second = getSharedOcrProvider()
    expect(first).not.toBeNull()
    expect(second).toBe(first)

    vi.stubEnv('VITE_AGENT_OCR_LANG', 'chi_sim')
    const third = getSharedOcrProvider()
    expect(third).not.toBeNull()
    expect(third).not.toBe(first)

    await disposeSharedOcrProvider()
  })
})
