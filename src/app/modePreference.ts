/**
 * Agent 模式偏好(M2 任务 5.2 / issue #39)。
 *
 * 只保存「Mock 还是真实 provider」这一位选择,不保存 baseURL 或任何凭据:
 * 凭据始终留在代理/环境变量侧。读到损坏值时必须回落到 Mock,而不是让面板白屏。
 */

export type AgentMode = 'mock' | 'real'

export const AGENT_MODE_KEY = 'ac::agent::mode::v1'

const AGENT_MODES: readonly AgentMode[] = ['mock', 'real']

export interface AgentModePreference {
  readonly mode: AgentMode
  /** 值损坏或存储不可用时的可见提示;正常读取时为 undefined */
  readonly warning?: string
}

function isAgentMode(value: unknown): value is AgentMode {
  return typeof value === 'string' && (AGENT_MODES as readonly string[]).includes(value)
}

type ModeStorage = Pick<Storage, 'getItem' | 'setItem'>

function defaultStorage(): ModeStorage | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.localStorage
  } catch {
    return undefined
  }
}

export function loadAgentMode(
  storage: ModeStorage | undefined = defaultStorage(),
): AgentModePreference {
  if (storage === undefined) return { mode: 'mock' }
  let raw: string | null
  try {
    raw = storage.getItem(AGENT_MODE_KEY)
  } catch {
    return { mode: 'mock', warning: '无法读取本地模式设置,已使用 Mock 模式' }
  }
  if (raw === null) return { mode: 'mock' }
  if (!isAgentMode(raw)) {
    return { mode: 'mock', warning: '本地模式设置无法识别,已回到 Mock 模式' }
  }
  return { mode: raw }
}

export function saveAgentMode(
  mode: AgentMode,
  storage: ModeStorage | undefined = defaultStorage(),
): boolean {
  if (storage === undefined) return false
  try {
    storage.setItem(AGENT_MODE_KEY, mode)
    return true
  } catch {
    // 配额或隐私模式:切换仍然生效,只是刷新后不保留
    return false
  }
}

/** 选了真实 provider 但当前环境没配置时,必须继续用 Mock,否则会拿到空 runtime。 */
export function resolveAgentMode(mode: AgentMode, hasRuntimeProvider: boolean): AgentMode {
  return mode === 'real' && hasRuntimeProvider ? 'real' : 'mock'
}
