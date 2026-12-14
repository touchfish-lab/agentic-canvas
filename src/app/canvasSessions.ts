import { CANVAS_PROMPT_STORAGE_PREFIX } from './canvasPromptQueue'
/** 本地多画布会话:M1 只做单机切换,不涉及协同或服务端。 */

import { agentSessionStorageKey } from '../agent/session/storage'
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
  /** 服务端标记该画布存在已落盘的 Agent 对话事件（纯问答画布不可视为空草稿） */
  readonly hasAgentEvents?: boolean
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
  // 文档内的标题与会话名称一致:导出的 JSON 里才是这张画布当前显示的名字(issue #154)
  document: CanvasDocument = createEmptyCanvasDocument({ title }),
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
export function isRecoverableDocument(value: unknown): boolean {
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

  const rawActiveId =
    typeof parsed.activeId === 'string' &&
    sessions.some((session) => session.id === parsed.activeId)
      ? parsed.activeId
      : sessions[0]!.id
  const nonEmptySessions = sessions.filter((session) => !isDisposableEmptySession(session))
  const cleanedState: CanvasSessionState =
    nonEmptySessions.length > 0
      ? {
          sessions: nonEmptySessions,
          activeId: nonEmptySessions.some((session) => session.id === rawActiveId)
            ? rawActiveId
            : sortCanvasSessionsByRecency(nonEmptySessions)[0]!.id,
        }
      : pruneEmptyCanvasSessions({ sessions, activeId: rawActiveId }, rawActiveId)

  return {
    state: cleanedState,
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
  const pruned = pruneEmptyCanvasSessions(state, state.activeId, storage)
  const trimmed: CanvasSessionState = {
    ...pruned,
    sessions: pruned.sessions.map((session) => ({
      ...session,
      transactions: (session.transactions ?? []).slice(-MAX_SESSION_TRANSACTIONS),
    })),
  }
  return writeLocalStorageEntry(storage, CANVAS_SESSIONS_STORAGE_KEY, JSON.stringify(trimmed))
}

// ==================== 画布列表管理(issue #154) ====================

/** 自动命名的基准名称:第一张画布直接使用,之后依次附加序号 */
export const UNTITLED_CANVAS_TITLE = '未命名画布'

const DEFAULT_UNTITLED_PATTERN = /^未命名画布(?: \d+)?$/

/** 判断标题是否为系统自动生成的默认未命名格式 */
export function isDefaultUntitledTitle(title: string): boolean {
  return DEFAULT_UNTITLED_PATTERN.test(title.trim())
}

/** 判断会话是否为可自动丢弃的空草稿（无元素、无事务、无对话记录且未被用户手动重命名） */
export function isDisposableEmptySession(
  session: CanvasSession,
  storage: Storage | null = getLocalStorageOrNull(),
): boolean {
  if (session.hasAgentEvents === true) return false
  if (!storage) return false
  if (!(
    Object.keys(session.document.elements).length === 0 &&
    (session.transactions?.length ?? 0) === 0 &&
    isDefaultUntitledTitle(session.title)
  ))
    return false
  // 只读问答和排队指令不会产生画布事务，不能把这些会话当作空草稿。
  try {
    return [agentSessionStorageKey(session.id), CANVAS_PROMPT_STORAGE_PREFIX + session.id].every(
      (key) => {
        const raw = storage.getItem(key)
        return raw === null || raw === '[]'
      },
    )
  } catch {
    return false
  }
}

/** 清理除保留项之外的所有闲置空草稿，保证至少留存一条可用会话 */
export function pruneEmptyCanvasSessions(
  state: CanvasSessionState,
  keepId?: string,
  storage: Storage | null = getLocalStorageOrNull(),
): CanvasSessionState {
  const kept = state.sessions.filter(
    (session) => session.id === keepId || !isDisposableEmptySession(session, storage),
  )
  if (kept.length === 0) {
    const fallback =
      state.sessions.find((session) => session.id === state.activeId) ?? state.sessions[0]
    return fallback ? { sessions: [fallback], activeId: fallback.id } : state
  }
  const activeId = kept.some((session) => session.id === state.activeId)
    ? state.activeId
    : kept[0]!.id
  return { sessions: kept, activeId }
}

/** 从首条用户指令提取简短可读的画布标题，并自动避免与已有画布重名 */
export function deriveCanvasTitleFromPrompt(
  prompt: string,
  sessions: readonly TitledSession[],
): string {
  const stripped = prompt
    .replace(/^\[技能:[^\]]+\]\s*/u, '')
    .replace(/^\/\S+\s*/u, '')
    .replace(/\s+/g, ' ')
    .replace(/^[，。！？、：；,.!?:;“”"'（）()【】[\]\s]+/, '')
    .replace(/[，。！？、：；,.!?:;“”"'\s]+$/, '')
    .trim()
  if (stripped === '') return nextUntitledCanvasTitle(sessions)
  const chars = Array.from(stripped)
  const base = chars.length > 14 ? `${chars.slice(0, 14).join('')}` : stripped
  return firstAvailableTitle(base, takenTitles(sessions))
}

/** 副本名称的后缀:复制得到的画布命名为「原名 副本」 */
export const COPY_TITLE_SUFFIX = '副本'

/** 命名与排序只关心会话的标题与更新时间,调用方直接传完整的会话列表即可 */
type TitledSession = Pick<CanvasSession, 'title'>

function takenTitles(sessions: readonly TitledSession[]): ReadonlySet<string> {
  return new Set(sessions.map((session) => session.title))
}

/** 从「base」「base 2」「base 3」…里取第一个没被占用的名称 */
function firstAvailableTitle(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base
  for (let index = 2; ; index += 1) {
    const candidate = `${base} ${index}`
    if (!taken.has(candidate)) return candidate
  }
}

/**
 * 新建画布的名称:列表里第一个没被占用的「未命名画布」「未命名画布 2」「未命名画布 3」…。
 *
 * 此前按「会话数 + 1」编号,删掉一张再新建就会与现存画布重名(issue #154);
 * 现在只看名称是否已被占用,任意删除 / 新建组合都不会出现同名画布。
 */
export function nextUntitledCanvasTitle(sessions: readonly TitledSession[]): string {
  return firstAvailableTitle(UNTITLED_CANVAS_TITLE, takenTitles(sessions))
}

/**
 * 复制画布的名称:「原名 副本」;已经有同名画布时依次为「原名 副本 2」「原名 副本 3」…
 */
export function nextCopyTitle(title: string, sessions: readonly TitledSession[]): string {
  return firstAvailableTitle(`${title.trim()} ${COPY_TITLE_SUFFIX}`.trim(), takenTitles(sessions))
}

/**
 * 「最近画布」列表的顺序:最近更新的排在最前,更新时间相同的保持原有先后(稳定排序)。
 * 只读派生,不改变会话状态里的存储顺序。
 */
export function sortCanvasSessionsByRecency<T extends Pick<CanvasSession, 'updatedAt'>>(
  sessions: readonly T[],
): T[] {
  return sessions.slice().sort((a, b) => b.updatedAt - a.updatedAt)
}

/** 把文档里的标题换成指定名称;名称已经一致时原样返回,不产生新的对象 */
export function withDocumentTitle(document: CanvasDocument, title: string): CanvasDocument {
  return document.title === title ? document : { ...document, title }
}

/** 重命名结果:成功时给出更新后的会话列表,失败时给出可以直接展示给用户的原因 */
export type CanvasRenameResult =
  | { readonly ok: true; readonly sessions: readonly CanvasSession[] }
  | { readonly ok: false; readonly message: string }

/**
 * 重命名一张画布,并把新名称同时写进它文档里的 `title`。
 *
 * 此前重命名只改会话名称,文档里的 `title` 一直是旧名字,导出的 JSON 内容与列表、顶栏显示的对不上。
 * 名称为空或与另一张画布重名时拒绝,保证列表里不出现同名画布。
 */
export function renameCanvasSession(
  sessions: readonly CanvasSession[],
  canvasId: string,
  title: string,
  updatedAt: number = Date.now(),
): CanvasRenameResult {
  const nextTitle = title.trim()
  if (nextTitle === '') return { ok: false, message: '画布名称不能为空，请输入一个名称' }
  const target = sessions.find((session) => session.id === canvasId)
  if (target === undefined) return { ok: false, message: '没有找到要重命名的画布' }
  // 同名画布只允许存在一张:列表里已有其它同名画布时一律拒绝,
  // 即使改的正是它自己也算冲突(列表被外部写坏时同样能挡住,不放进第二个同名画布)
  if (sessions.some((session) => session.id !== canvasId && session.title === nextTitle)) {
    return { ok: false, message: `已有名为「${nextTitle}」的画布，请换一个名称` }
  }
  // 名称没变、也没有同名冲突:无需改动,原样返回同一个列表
  if (target.title === nextTitle) return { ok: true, sessions }
  return {
    ok: true,
    sessions: sessions.map((session) =>
      session.id === canvasId
        ? {
            ...session,
            title: nextTitle,
            document: withDocumentTitle(session.document, nextTitle),
            updatedAt,
          }
        : session,
    ),
  }
}

/** 文档是纯 JSON 数据,按持久化同样的方式深拷贝:副本与原画布不共享任何对象 */
function cloneDocument(document: CanvasDocument): CanvasDocument {
  return JSON.parse(JSON.stringify(document)) as CanvasDocument
}

/**
 * 复制画布:文档(连同全部元素)与归因事务流深拷贝为一个新会话,名称为「原名 副本」。
 * 元素标识原样保留,事务流里的元素引用才仍然成立(导入画布同理)。
 */
export function duplicateCanvasSession(
  source: CanvasSession,
  sessions: readonly TitledSession[],
): CanvasSession {
  const title = nextCopyTitle(source.title, sessions)
  return createCanvasSession(
    title,
    // 文档标题与副本名称一致:导出的 JSON 里就是副本当前显示的名字(issue #154)
    withDocumentTitle(cloneDocument(source.document), title),
    // 归因事务流同样深拷贝,副本与原画布不共享任何对象
    JSON.parse(JSON.stringify(source.transactions ?? [])) as AttributedTransaction[],
  )
}

/** 复制对话记录只需要存储的读写两个方法,便于在存储不可用的环境里替换 */
export type SessionRecordStorage = Pick<Storage, 'getItem' | 'setItem'>

/**
 * 把一张画布已落盘的对话记录原样复制给另一张画布(复制画布时调用)。
 * 对话记录按画布标识分键存放;源画布没有记录、或存储不可用时不写入,返回是否写入了记录。
 */
export function copyCanvasAgentSession(
  sourceId: string,
  targetId: string,
  storage: SessionRecordStorage = window.localStorage,
): boolean {
  try {
    const raw = storage.getItem(agentSessionStorageKey(sourceId))
    if (raw === null) return false
    storage.setItem(agentSessionStorageKey(targetId), raw)
    return true
  } catch {
    // 隐私模式、配额已满等:画布内容仍已复制,只是对话记录没带过去
    return false
  }
}

const MINUTE_MS = 60_000
const HOUR_MS = 3_600_000
const DAY_MS = 86_400_000

/** 本地日历日的序号:「昨天」「N 天前」按日历天计算,而不是满 24 小时 */
function calendarDay(timestamp: number): number {
  const date = new Date(timestamp)
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS
}

/**
 * 画布更新时间的相对说法(本地时区):「刚刚」「3 分钟前」「2 小时前」「昨天」「3 天前」;
 * 超过一周直接写日期(「12月5日」),跨年时带上年份。
 */
export function formatCanvasUpdatedTime(updatedAt: number, now: number = Date.now()): string {
  const elapsed = now - updatedAt
  // 时间戳无效或晚于当前时间(时钟回拨)时,按刚刚更新处理
  if (!Number.isFinite(elapsed) || elapsed < MINUTE_MS) return '刚刚'
  const days = calendarDay(now) - calendarDay(updatedAt)
  // 超出日期可表示范围的时间戳无法换算成日历天,同样按刚刚更新处理
  if (Number.isNaN(days)) return '刚刚'
  // 先按日历天区分「昨天」「N 天前」:哪怕只隔几分钟,跨过午夜就是「昨天」
  if (days >= 1) {
    if (days === 1) return '昨天'
    if (days < 7) return `${days} 天前`
    const date = new Date(updatedAt)
    const monthDay = `${date.getMonth() + 1}月${date.getDate()}日`
    return date.getFullYear() === new Date(now).getFullYear()
      ? monthDay
      : `${date.getFullYear()}年${monthDay}`
  }
  // 仍在同一个日历日内:不足一小时按分钟,否则按小时
  if (elapsed < HOUR_MS) return `${Math.floor(elapsed / MINUTE_MS)} 分钟前`
  return `${Math.floor(elapsed / HOUR_MS)} 小时前`
}

/** 更新时间的完整写法(悬停时展示):2026/12/5 14:03 */
export function formatCanvasUpdatedClock(updatedAt: number): string {
  const date = new Date(updatedAt)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}
