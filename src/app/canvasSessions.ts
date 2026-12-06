/** 本地多画布会话:M1 只做单机切换,不涉及协同或服务端。 */

import { checkStructureInvariants } from '../canvas/invariants'
import {
  type StorageWriteResult,
  getLocalStorageOrNull,
  writeLocalStorageEntry,
} from '../canvas/persistence'
import {
  createEmptyCanvasDocument,
  CURRENT_SCHEMA_VERSION,
  type CanvasDocument,
  type CanvasElement,
} from '../shared/element'
import { type AttributedTransaction, validateTransactionAttribution } from '../shared/transaction'

export const MAX_SESSION_TRANSACTIONS = 200

export interface CanvasSession {
  readonly id: string
  readonly title: string
  readonly document: CanvasDocument
  readonly transactions?: readonly AttributedTransaction[]
  readonly updatedAt: number
}

export interface CanvasSessionState {
  readonly sessions: readonly CanvasSession[]
  readonly activeId: string
}

/** 会话列表读取结果:state 为 null 表示没有可用会话(首次启动或全部损坏) */
export interface CanvasSessionsLoadResult {
  readonly state: CanvasSessionState | null
  /** 会话数据损坏时的可读原因,由 App 与恢复提示合并展示 */
  readonly warning?: string
}

export const CANVAS_SESSIONS_STORAGE_KEY = 'ac::canvas::sessions::v1'

function createId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `canvas-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

export function createCanvasSession(
  title: string,
  document: CanvasDocument = createEmptyCanvasDocument(),
  transactions: readonly AttributedTransaction[] = [],
): CanvasSession {
  return {
    id: createId(),
    title,
    document,
    transactions: transactions.slice(-MAX_SESSION_TRANSACTIONS),
    updatedAt: Date.now(),
  }
}

function sanitizeTransactions(value: unknown): readonly AttributedTransaction[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((item): item is AttributedTransaction => validateTransactionAttribution(item).ok)
    .slice(-MAX_SESSION_TRANSACTIONS)
}

/**
 * 会话快照的结构校验。
 *
 * 会话键是第二条持久化路径,内容同样可能被写坏(旧版本格式、手工改库、外部写入)。
 * 若把未经校验的文档交给 `store.reset`,结构不变量会在 effect 中抛错并卸载整棵树
 * (表现为整页白屏),因此这里在读取边界就按与 store 相同的规则校验一遍。
 */
function isRecoverableDocument(value: unknown): boolean {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const document = value as Partial<CanvasDocument>
  if (typeof document.schemaVersion !== 'number') return false
  if (document.schemaVersion > CURRENT_SCHEMA_VERSION) return false
  const elements = document.elements
  if (elements === null || typeof elements !== 'object' || Array.isArray(elements)) return false
  try {
    checkStructureInvariants(elements as Readonly<Record<string, CanvasElement>>)
    return true
  } catch {
    return false
  }
}

export function loadCanvasSessions(): CanvasSessionsLoadResult {
  let raw: string | null
  try {
    raw = window.localStorage.getItem(CANVAS_SESSIONS_STORAGE_KEY)
  } catch {
    // 存储不可用(隐私模式等):按首次启动处理,不视为数据损坏
    return { state: null }
  }
  if (!raw) return { state: null }

  const parsed = ((): Partial<CanvasSessionState> | null => {
    try {
      return JSON.parse(raw) as Partial<CanvasSessionState>
    } catch {
      return null
    }
  })()
  if (parsed === null || !Array.isArray(parsed.sessions)) {
    return { state: null, warning: '本地画布列表无法解析, 已按新画布启动' }
  }

  const candidates = parsed.sessions.filter(
    (session): session is CanvasSession =>
      session !== null &&
      typeof session === 'object' &&
      typeof session.id === 'string' &&
      typeof session.title === 'string' &&
      typeof session.updatedAt === 'number',
  )
  const sessions = candidates
    .filter((session) => isRecoverableDocument(session.document))
    .map((session) => ({
      ...session,
      transactions: sanitizeTransactions((session as { transactions?: unknown }).transactions),
    }))
  const dropped = parsed.sessions.length - sessions.length

  if (sessions.length === 0) {
    return {
      state: null,
      warning:
        dropped > 0
          ? `本地画布数据损坏, 已跳过 ${dropped} 个无法恢复的画布并新建空画布`
          : '本地画布列表为空, 已新建空画布',
    }
  }

  return {
    state: {
      sessions,
      activeId:
        typeof parsed.activeId === 'string' &&
        sessions.some((session) => session.id === parsed.activeId)
          ? parsed.activeId
          : sessions[0]!.id,
    },
    ...(dropped > 0 ? { warning: `本地画布数据损坏, 已跳过 ${dropped} 个无法恢复的画布` } : {}),
  }
}

/**
 * 把会话列表写入本地存储, 并带回成败结果(issue #159): 失败不影响当前会话, 但会如实告诉调用方。
 * @param storage 浏览器 Storage; 不传时用 window.localStorage, 访问不了按「本地存储不可用」上报
 */
export function saveCanvasSessions(
  state: CanvasSessionState,
  storage: Storage | null = getLocalStorageOrNull(),
): StorageWriteResult {
  const trimmed: CanvasSessionState = {
    ...state,
    sessions: state.sessions.map((session) => ({
      ...session,
      transactions: (session.transactions ?? []).slice(-MAX_SESSION_TRANSACTIONS),
    })),
  }
  return writeLocalStorageEntry(storage, CANVAS_SESSIONS_STORAGE_KEY, JSON.stringify(trimmed))
}
