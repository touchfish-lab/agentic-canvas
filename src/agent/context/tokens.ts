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
}

export interface TokenBudget {
  readonly contextWindow: number
  readonly outputTokens: number
  readonly inputLimit: number
}

const DEFAULT_CONTEXT_WINDOW = 128_000
const DEFAULT_OUTPUT_TOKENS = 2_048

export function resolveTokenBudget(model: string, options: TokenBudgetOptions = {}): TokenBudget {
  const contextWindow =
    options.contextWindow ?? MODEL_CONTEXT_WINDOWS[model] ?? DEFAULT_CONTEXT_WINDOW
  const outputTokens = Math.min(
    options.outputTokens ?? DEFAULT_OUTPUT_TOKENS,
    Math.max(256, Math.floor(contextWindow / 4)),
  )
  return {
    contextWindow,
    outputTokens,
    inputLimit: Math.max(256, contextWindow - outputTokens),
  }
}

export function estimateJsonTokens(value: unknown): number {
  return estimateTokens(JSON.stringify(value) ?? '')
}
