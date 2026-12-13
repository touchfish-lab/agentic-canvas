/**
 * 可选本地 OCR provider：动态加载 tesseract.js 提取图片文字并复用共享 Worker。
 * 该模块专用于文字识别，提取结果作为外部不可信资料写入上下文。
 */

import type Tesseract from 'tesseract.js'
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

export type OcrWorkerLike = Pick<Tesseract.Worker, 'recognize' | 'terminate'>

export type CreateOcrWorkerFn = (
  lang: string,
  oem?: number,
  options?: Partial<Tesseract.WorkerOptions>,
) => Promise<OcrWorkerLike>

export interface TesseractOcrProviderOptions {
  readonly lang?: string
  readonly initTimeoutMs?: number
  readonly recognizeTimeoutMs?: number
  readonly idleReleaseMs?: number
  readonly workerOptions?: Partial<Tesseract.WorkerOptions>
  readonly createWorker?: CreateOcrWorkerFn
}

/** Worker 初始化（含脚本与语言训练包加载）超时阈值（ms）。 */
export const OCR_INIT_TIMEOUT_MS = 15_000
/** 单张图片识别超时阈值（ms）。 */
export const OCR_RECOGNIZE_TIMEOUT_MS = 12_000
/** 空闲超过该时长后自动释放常驻 WASM Worker（ms）。 */
export const OCR_IDLE_RELEASE_MS = 60_000

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms)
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

/** 从 tesseract.js v6 的 blocks 结构中提取非空行文本列表。 */
export function extractLinesFromBlocks(
  blocks: readonly Tesseract.Block[] | null | undefined,
): string[] {
  if (!Array.isArray(blocks)) return []
  const lines: string[] = []
  for (const block of blocks) {
    for (const paragraph of block.paragraphs ?? []) {
      for (const line of paragraph.lines ?? []) {
        const text = typeof line.text === 'string' ? line.text.trim() : ''
        if (text !== '') lines.push(text)
      }
    }
  }
  return lines
}

function readEnvWorkerOptions(): Partial<Tesseract.WorkerOptions> {
  const options: Partial<Tesseract.WorkerOptions> = {
    logger: () => undefined,
  }
  const workerPath = import.meta.env.VITE_AGENT_OCR_WORKER_PATH?.trim()
  const langPath = import.meta.env.VITE_AGENT_OCR_LANG_PATH?.trim()
  const corePath = import.meta.env.VITE_AGENT_OCR_CORE_PATH?.trim()
  if (workerPath !== undefined && workerPath !== '') options.workerPath = workerPath
  if (langPath !== undefined && langPath !== '') options.langPath = langPath
  if (corePath !== undefined && corePath !== '') options.corePath = corePath
  return options
}

async function defaultCreateWorker(
  lang: string,
  oem?: number,
  options?: Partial<Tesseract.WorkerOptions>,
): Promise<OcrWorkerLike> {
  const module = await import('tesseract.js')
  return await module.createWorker(lang, oem, options)
}

export class TesseractOcrProvider implements OcrProvider {
  readonly id = 'tesseract-ocr'
  private readonly lang: string
  private readonly initTimeoutMs: number
  private readonly recognizeTimeoutMs: number
  private readonly idleReleaseMs: number
  private readonly workerOptions: Partial<Tesseract.WorkerOptions>
  private readonly createWorkerFn: CreateOcrWorkerFn

  private workerPromise: Promise<OcrWorkerLike> | null = null
  private idleTimer: ReturnType<typeof setTimeout> | null = null
  private activeJobs = 0

  constructor(options: TesseractOcrProviderOptions = {}) {
    this.lang = options.lang || import.meta.env.VITE_AGENT_OCR_LANG || 'eng+chi_sim'
    this.initTimeoutMs = options.initTimeoutMs ?? OCR_INIT_TIMEOUT_MS
    this.recognizeTimeoutMs = options.recognizeTimeoutMs ?? OCR_RECOGNIZE_TIMEOUT_MS
    this.idleReleaseMs = options.idleReleaseMs ?? OCR_IDLE_RELEASE_MS
    this.workerOptions = { ...readEnvWorkerOptions(), ...options.workerOptions }
    this.createWorkerFn = options.createWorker ?? defaultCreateWorker
  }

  private clearIdleTimer(): void {
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer)
      this.idleTimer = null
    }
  }

  private scheduleIdleRelease(): void {
    this.clearIdleTimer()
    if (this.idleReleaseMs <= 0 || this.workerPromise === null) return
    const timer = setTimeout(() => {
      this.idleTimer = null
      if (this.activeJobs === 0) {
        void this.dispose()
      }
    }, this.idleReleaseMs)
    ;(timer as { unref?: () => void }).unref?.()
    this.idleTimer = timer
  }

  private async acquireWorker(): Promise<OcrWorkerLike> {
    if (this.workerPromise === null) {
      const rawInit = this.createWorkerFn(this.lang, 1, this.workerOptions)
      const guardedInit = withTimeout(rawInit, this.initTimeoutMs, 'OCR 初始化超时')
      this.workerPromise = guardedInit
      // 若初始化超时后底层异步任务最终完成，主动终止孤立 Worker 防止内存泄漏
      void rawInit.then(
        (lateWorker) => {
          if (this.workerPromise !== guardedInit) {
            void lateWorker.terminate().catch(() => undefined)
          }
        },
        () => undefined,
      )
      try {
        return await guardedInit
      } catch (error) {
        if (this.workerPromise === guardedInit) {
          this.workerPromise = null
        }
        throw error
      }
    }
    return await this.workerPromise
  }

  async recognize(image: AgentImage): Promise<OcrResult> {
    this.clearIdleTimer()
    this.activeJobs += 1
    try {
      const worker = await this.acquireWorker()
      const dataUrl = `data:${image.mediaType};base64,${image.data}`
      const result = await withTimeout(
        worker.recognize(dataUrl, {}, { text: true, blocks: true }),
        this.recognizeTimeoutMs,
        'OCR 识别超时',
      )
      const text = typeof result.data.text === 'string' ? result.data.text.trim() : ''
      const lines = extractLinesFromBlocks(result.data.blocks)
      return {
        text,
        lines,
        ...(typeof result.data.confidence === 'number'
          ? { confidence: result.data.confidence }
          : {}),
      }
    } catch (error) {
      await this.dispose()
      throw error
    } finally {
      this.activeJobs = Math.max(0, this.activeJobs - 1)
      if (this.activeJobs === 0 && this.workerPromise !== null) {
        this.scheduleIdleRelease()
      }
    }
  }

  /** 主动终止底层 Worker 并重置状态，便于下一次调用重新初始化。 */
  async dispose(): Promise<void> {
    this.clearIdleTimer()
    const current = this.workerPromise
    this.workerPromise = null
    if (current === null) return
    try {
      const worker = await current
      await worker.terminate()
    } catch {
      // 初始化本就失败或超时时，无需再次抛出终止阶段异常
    }
  }
}

let sharedEntry: { readonly key: string; readonly provider: TesseractOcrProvider } | null = null

function sharedConfigKey(): string {
  return [
    import.meta.env.VITE_AGENT_OCR_LANG ?? '',
    import.meta.env.VITE_AGENT_OCR_WORKER_PATH ?? '',
    import.meta.env.VITE_AGENT_OCR_LANG_PATH ?? '',
    import.meta.env.VITE_AGENT_OCR_CORE_PATH ?? '',
  ].join('|')
}

export function createOcrProvider(
  options?: TesseractOcrProviderOptions,
): TesseractOcrProvider | null {
  if (import.meta.env.VITE_AGENT_OCR === 'off') return null
  return new TesseractOcrProvider(options)
}

/** 获取模块级共享 OCR provider 单例，避免连续消息重复拉起 WASM Worker。 */
export function getSharedOcrProvider(): TesseractOcrProvider | null {
  if (import.meta.env.VITE_AGENT_OCR === 'off') {
    if (sharedEntry !== null) {
      const prev = sharedEntry.provider
      sharedEntry = null
      void prev.dispose()
    }
    return null
  }
  const key = sharedConfigKey()
  if (sharedEntry !== null && sharedEntry.key === key) {
    return sharedEntry.provider
  }
  if (sharedEntry !== null) {
    void sharedEntry.provider.dispose()
  }
  const provider = new TesseractOcrProvider()
  sharedEntry = { key, provider }
  return provider
}

/** 销毁共享 OCR 单例及其底层 Worker（页面卸载或测试清理时调用）。 */
export async function disposeSharedOcrProvider(): Promise<void> {
  const current = sharedEntry
  sharedEntry = null
  if (current !== null) {
    await current.provider.dispose()
  }
}
