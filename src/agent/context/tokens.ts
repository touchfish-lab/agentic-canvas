/** provider 无关的 token 估算与 context window 预算。 */

/** 粗略估算:ASCII 约 4 chars/token,CJK 近似 1 char/token。 */
export function estimateTokens(text: string): number {
  let cjk = 0
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index)
    if (code >= 0x2e80 && code <= 0x9fff) cjk += 1
  }
  return Math.ceil(cjk + (text.length - cjk) / 4)
}

const MODEL_CONTEXT_WINDOWS: Readonly<Record<string, number>> = {
  'deepseek-flash': 128_000,
  'deepseek-v4-pro': 128_000,
  'deepseek-chat': 128_000,
  'deepseek-reasoner': 128_000,
  'gpt-4o': 128_000,
  'gpt-4o-mini': 128_000,
  'gpt-4.1': 1_000_000,
  'claude-sonnet-4-20250514': 200_000,
  'claude-3-7-sonnet': 200_000,
}

export interface TokenBudgetOptions {
  readonly contextWindow?: number
  readonly outputTokens?: number
  /** DSH 风格的安全余量;默认按窗口/预算缩放,可用环境配置覆盖。 */
  readonly headroomTokens?: number
  readonly thresholdRatio?: number
  readonly retainRatio?: number
}

export interface TokenBudget {
  readonly contextWindow: number
  readonly outputTokens: number
  readonly inputLimit: number
  /** 达到该估算值就开始 compaction。 */
  readonly thresholdTokens: number
  /** 保留的最近历史 tail 预算。 */
  readonly retainTokens: number
  readonly headroomTokens: number
}

const DEFAULT_CONTEXT_WINDOW = 128_000
const DEFAULT_OUTPUT_TOKENS = 2_048
const DEFAULT_THRESHOLD_RATIO = 0.8
const DEFAULT_RETAIN_RATIO = 0.16
const DEFAULT_HEADROOM_TOKENS = 65_536

export function resolveTokenBudget(model: string, options: TokenBudgetOptions = {}): TokenBudget {
  const contextWindow =
    options.contextWindow ?? MODEL_CONTEXT_WINDOWS[model] ?? DEFAULT_CONTEXT_WINDOW
  const outputTokens = Math.min(
    options.outputTokens ?? DEFAULT_OUTPUT_TOKENS,
    Math.max(256, Math.floor(contextWindow / 4)),
  )
  const inputLimit = Math.max(256, contextWindow - outputTokens)
  const headroomTokens = Math.min(
    options.headroomTokens ?? DEFAULT_HEADROOM_TOKENS,
    Math.max(0, Math.floor(inputLimit * 0.25)),
  )
  const pressureBudget = Math.max(0, inputLimit - headroomTokens)
  const thresholdTokens = Math.max(
    1,
    Math.floor(
      Math.min(contextWindow * (options.thresholdRatio ?? DEFAULT_THRESHOLD_RATIO), pressureBudget),
    ),
  )
  const retainTokens = Math.max(
    1,
    Math.floor(inputLimit * (options.retainRatio ?? DEFAULT_RETAIN_RATIO)),
  )
  return {
    contextWindow,
    outputTokens,
    inputLimit,
    thresholdTokens,
    retainTokens,
    headroomTokens,
  }
}

export function estimateJsonTokens(value: unknown): number {
  return estimateTokens(JSON.stringify(value) ?? '')
}
