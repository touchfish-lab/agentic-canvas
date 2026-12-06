/**
 * 画布持久化装配(任务 5.3, M1-G)
 *
 * 规范依据: openspec/changes/m1-vertical-slice/specs/canvas-store/spec.md(画布刷新恢复)
 * 设计依据: openspec/changes/m1-vertical-slice/design.md (M1-G)
 * 职责归属: 成员 A (画布引擎与协同通道)
 *
 * 职责: 把 shared 层的分键存储服务(store)与画布 store 串成完整链路:
 * - 启动: 从存储加载文档 → 版本校验 → 恢复 / 空画布兜底并提示
 * - 保存: 订阅 store 事件, 事务应用或重置后自动保存文档单键
 * - 成败上报(issue #159): 三处本地写入(画布文档 / 会话列表 / 待发送队列)都带回成败结果,
 *   不再静默吞掉; 界面据此显示真实的保存状态
 *
 * 底层序列化、schemaVersion 校验与损坏兜底由 shared/persistence.ts 承担,
 * 本文件只做装配, 不重复实现校验逻辑。
 */

import type { CanvasStore } from '../shared/store'
import {
  createEmptyCanvasDocument,
  serializeCanvasDocument,
  type CanvasDocument,
} from '../shared/element'
import {
  type NamespaceStorageService,
  DEFAULT_DOCUMENT_STORAGE_KEY,
  LocalStorageNamespaceAdapter,
  type StorageLike,
  loadDocumentFromStorage,
} from '../shared/persistence'

/** 启动恢复结果 */
export interface RestoreResult {
  /** 存储中存在文档并已恢复到 store */
  readonly restored: boolean
  /** 数据损坏或版本不可识别时的提示信息 */
  readonly warning?: string
}

/**
 * 启动时从存储恢复画布(任务 5.3)
 *
 * 存储为空: 保持 store 初始空文档, 不产生提示;
 * 存储损坏或版本不可识别: 以空画布兜底并返回 warning, 画布保持可用;
 * 数据结构非法 (如悬挂连线、元素字段残缺, 审查整改 3.1/5.2 联动): 同样以空画布兜底并提示, 不让页面崩溃;
 * 存储正常: 恢复元素集合, 刷新后状态与刷新前一致。
 */
export function restoreCanvasFromStorage(
  store: CanvasStore,
  storage: NamespaceStorageService,
  key: string = DEFAULT_DOCUMENT_STORAGE_KEY,
): RestoreResult {
  const { document, found, warning } = loadDocumentFromStorage(storage, key)
  if (!found) {
    return { restored: false }
  }

  // store.reset 现已强制结构不变量校验 (审查整改 3.1), 结构非法数据在此兜底而非向上抛出
  try {
    store.reset(document)
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    store.reset(createEmptyCanvasDocument())
    return { restored: true, warning: `画布数据结构校验失败, 已以空画布兜底: ${reason}` }
  }
  return warning === undefined ? { restored: true } : { restored: true, warning }
}

/* ---------------------------------------------------------------------------
 * 本地写入的成败结果(issue #159)
 *
 * shared 层的 LocalStorageNamespaceAdapter 为了不崩, 会在 setRawItem 里吞掉写入异常,
 * 而它的导出签名属于公共契约、本 issue 不能改。所以这里做两件事:
 * 1. 装配应用使用的存储时, 给适配器传一个「先记下异常、再原样抛出」的后端包装,
 *    被吞掉的异常由此取回, 失败原因才能如实告诉用户;
 * 2. 每次写入后回读核对 —— 有浏览器把配额错误推迟到下一次访问才抛,
 *    只在 setItem 外包一层 try/catch 会漏判, 回读与写入内容一致才算成功。
 * ------------------------------------------------------------------------- */

/** 写入失败的两种形态 */
export type StorageWriteFailureKind =
  /** 本地存储整体不可用(隐私模式 / 站点数据被拦截): 本次打开页面期间的改动都写不进本机 */
  | 'unavailable'
  /** 这一次没有写进去(多为配额已满): 之后仍有写成功的可能, 可以重试 */
  | 'failed'

/** 本地写入的结果: 失败时带上给用户看的原因 */
export type StorageWriteResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly kind: StorageWriteFailureKind; readonly reason: string }

/** 配额类失败的原因 */
export const STORAGE_QUOTA_REASON = '浏览器本地存储空间已满'
/** 本地存储整体不可用的原因 */
export const STORAGE_UNAVAILABLE_REASON = '浏览器禁用了本地存储'
/** 既没有抛异常、回读也对不上的失败原因 */
const STORAGE_WRITE_REJECTED_REASON = '浏览器没有完成这次本地写入'

/** 回读与写入内容不一致、但没有任何异常时的占位, 交给 classifyStorageWriteError 翻译 */
const WRITE_NOT_APPLIED = Symbol('write-not-applied')

const WRITE_OK: StorageWriteResult = { ok: true }

/** DOMException 的两个配额错误码: 22 为标准 QUOTA_EXCEEDED_ERR, 1014 为 Firefox 的旧写法 */
const QUOTA_ERROR_CODES = new Set([22, 1014])
const QUOTA_ERROR_NAMES = new Set(['QuotaExceededError', 'NS_ERROR_DOM_QUOTA_REACHED'])

function errorName(error: unknown): string {
  if (typeof error !== 'object' || error === null) return ''
  const name = (error as { name?: unknown }).name
  return typeof name === 'string' ? name : ''
}

function errorCode(error: unknown): unknown {
  if (typeof error !== 'object' || error === null) return undefined
  return (error as { code?: unknown }).code
}

export function storageUnavailableResult(): StorageWriteResult {
  return { ok: false, kind: 'unavailable', reason: STORAGE_UNAVAILABLE_REASON }
}

/** 把写入时捕获到的异常翻译成给用户看的失败原因 */
export function classifyStorageWriteError(error: unknown): StorageWriteResult {
  const name = errorName(error)
  const code = errorCode(error)
  // 访问本地存储本身被浏览器拒绝: 不是这一次写多了, 而是整个存储都不可用
  if (name === 'SecurityError') return storageUnavailableResult()
  if (QUOTA_ERROR_NAMES.has(name) || (typeof code === 'number' && QUOTA_ERROR_CODES.has(code))) {
    return { ok: false, kind: 'failed', reason: STORAGE_QUOTA_REASON }
  }
  return { ok: false, kind: 'failed', reason: STORAGE_WRITE_REJECTED_REASON }
}

/** 写入收尾: 本地存储整体不可用时一律按不可用上报, 否则看捕获到的异常 */
function settleStorageWrite(
  failure: unknown,
  applied: boolean,
  unavailable: boolean,
): StorageWriteResult {
  if (unavailable) return storageUnavailableResult()
  if (failure !== null) return classifyStorageWriteError(failure)
  return applied ? WRITE_OK : classifyStorageWriteError(WRITE_NOT_APPLIED)
}

/* ---------------------------------------------------------------------------
 * 本地存储整体不可用时的兜底
 *
 * 隐私模式或站点数据被拦截时, 访问 window.localStorage 本身就会抛错。
 * 这里用一个内存替身顶替它: 应用里其余读写本地偏好的地方(供应商设置、主题、协同模式等)
 * 不必逐个设防, 界面照常可用; 代价是这次打开页面期间的任何改动都不会保存,
 * 保存状态层据此如实显示「当前不会保存」。
 * ------------------------------------------------------------------------- */

/** 由本模块装上的内存替身: 出现在 window.localStorage 上即代表本地存储整体不可用 */
const localStorageFallbacks = new WeakSet<object>()

/** 内存后端, 接口形状与 StorageLike 一致 */
class MemoryStorageLike implements StorageLike {
  private readonly map = new Map<string, string>()

  get length(): number {
    return this.map.size
  }

  getItem(key: string): string | null {
    return this.map.get(key) ?? null
  }

  setItem(key: string, value: string): void {
    this.map.set(key, value)
  }

  removeItem(key: string): void {
    this.map.delete(key)
  }

  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null
  }
}

/** 这个存储对象是不是本模块装的内存替身(是则代表本地存储整体不可用) */
export function isLocalStorageFallback(storage: unknown): boolean {
  return typeof storage === 'object' && storage !== null && localStorageFallbacks.has(storage)
}

/** 读取 window.localStorage; 访问即抛错或根本不存在时返回 null, 由调用方按「本地存储不可用」处理 */
export function getLocalStorageOrNull(): Storage | null {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage ?? null
  } catch {
    return null
  }
}

/** 解析应用该用的本地存储后端; localStorage 不可访问时装上内存替身 */
function resolveLocalStorageBackend(): { backend: StorageLike; unavailable: boolean } {
  const native = getLocalStorageOrNull()
  if (native !== null) {
    // 重复初始化(如开发模式下的 StrictMode)时拿到的可能正是先前装上的替身
    return { backend: native, unavailable: isLocalStorageFallback(native) }
  }

  const fallback = new MemoryStorageLike()
  localStorageFallbacks.add(fallback)
  if (typeof window !== 'undefined') {
    try {
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        enumerable: true,
        writable: true,
        value: fallback,
      })
    } catch {
      // 个别环境不允许替换: 其余模块的读写仍会失败, 这里至少保证画布持久化自身不崩
    }
  }
  return { backend: fallback, unavailable: true }
}

/**
 * 直接写 localStorage 的入口(会话列表 / 待发送队列共用): 写入后带回成败结果, 任何异常都不向外抛。
 *
 * - 内容已经原样在存储里时不重复写: 打开页面、切换画布时会把读出来的内容再写一遍, 那不是新的改动;
 * - 写完回读核对, 兼容把配额错误推迟到下一次访问才抛的浏览器。
 *
 * @param value 要写入的文本; 传 null 表示删除该键
 */
export function writeLocalStorageEntry(
  storage: Storage | null,
  key: string,
  value: string | null,
): StorageWriteResult {
  if (storage === null) return storageUnavailableResult()
  const unavailable = isLocalStorageFallback(storage)

  let alreadyStored = false
  try {
    alreadyStored = storage.getItem(key) === value
  } catch {
    // 读不出来就按「还没写进去」处理, 由下面的写入给出结果
  }
  if (alreadyStored) return unavailable ? storageUnavailableResult() : WRITE_OK

  let failure: unknown = null
  let stored: string | null = null
  try {
    if (value === null) storage.removeItem(key)
    else storage.setItem(key, value)
    stored = storage.getItem(key)
  } catch (error) {
    failure = error
  }
  return settleStorageWrite(failure, stored === value, unavailable)
}

/** 应用使用的画布存储: 命名空间存储服务 + 打开页面时探测到的本地存储可用性 */
export interface AppCanvasStorage {
  /** 命名空间存储服务: 启动恢复与自动保存照旧经过它 */
  readonly storage: LocalStorageNamespaceAdapter
  /** 打开页面时本地存储整体不可用的原因; 可用时为 null */
  readonly unavailableReason: string | null
}

type DocumentWriter = (document: CanvasDocument, key: string) => StorageWriteResult

/** 经 createAppCanvasStorage 装配的存储 → 能取回被吞异常的写入函数 */
const documentWriters = new WeakMap<NamespaceStorageService, DocumentWriter>()

/**
 * 装配应用使用的画布存储。
 *
 * @param backend 浏览器 Storage 替身; 不传时解析 window.localStorage, 不可访问则装内存替身
 */
export function createAppCanvasStorage(backend?: StorageLike): AppCanvasStorage {
  const resolved =
    backend === undefined ? resolveLocalStorageBackend() : { backend, unavailable: false }

  // 包住真正的后端: 写入与读取抛出的异常先记下来再原样抛出。
  // shared 适配器会把这个异常吞掉, 这里是唯一能拿到「为什么没写进去」的位置。
  let captured: unknown = null
  let watching = false
  const record = (error: unknown): void => {
    if (watching) captured = error
  }
  const observed: StorageLike = {
    get length() {
      return resolved.backend.length
    },
    getItem(key) {
      try {
        return resolved.backend.getItem(key)
      } catch (error) {
        record(error)
        throw error
      }
    },
    setItem(key, value) {
      try {
        resolved.backend.setItem(key, value)
      } catch (error) {
        record(error)
        throw error
      }
    },
    removeItem(key) {
      resolved.backend.removeItem(key)
    },
    key(index) {
      return resolved.backend.key(index)
    },
  }

  const storage = new LocalStorageNamespaceAdapter(observed)

  const write: DocumentWriter = (document, key) => {
    const raw = serializeCanvasDocument(document)
    let failure: unknown = null
    let applied = false
    captured = null
    watching = true
    try {
      if (storage.getRawItem('canvas', key) === raw) {
        // 内容已经原样在存储里: 不是新的改动, 不重复写
        applied = true
      } else {
        // 预读阶段的异常不代表这次写入的结果, 从这里开始才计入
        captured = null
        storage.setRawItem('canvas', key, raw)
        applied = storage.getRawItem('canvas', key) === raw
      }
    } catch (error) {
      failure = error
    }
    watching = false
    // 被 shared 适配器吞掉的异常在这里取回
    if (captured !== null) failure = captured
    return settleStorageWrite(failure, applied, resolved.unavailable)
  }

  documentWriters.set(storage, write)
  return {
    storage,
    unavailableReason: resolved.unavailable ? STORAGE_UNAVAILABLE_REASON : null,
  }
}

/**
 * 写入画布文档并带回成败结果。
 *
 * 经 createAppCanvasStorage 装配的存储能取回被 shared 适配器吞掉的异常, 失败原因准确;
 * 其它存储服务(如测试用的内存适配器)只能靠回读核对, 失败时给出通用原因。
 */
export function saveDocumentWithResult(
  storage: NamespaceStorageService,
  document: CanvasDocument,
  key: string = DEFAULT_DOCUMENT_STORAGE_KEY,
): StorageWriteResult {
  const observedWriter = documentWriters.get(storage)
  if (observedWriter !== undefined) return observedWriter(document, key)

  let failure: unknown = null
  let applied = false
  try {
    const raw = serializeCanvasDocument(document)
    if (storage.getRawItem('canvas', key) === raw) {
      applied = true
    } else {
      storage.setRawItem('canvas', key, raw)
      applied = storage.getRawItem('canvas', key) === raw
    }
  } catch (error) {
    failure = error
  }
  return settleStorageWrite(failure, applied, false)
}

/**
 * 挂接自动保存: 事务应用或画布重置后将文档写入存储(单键), 并把成败交给 onWrite
 * @returns 取消挂接函数
 */
export function attachPersistenceSaver(
  store: CanvasStore,
  storage: NamespaceStorageService,
  key: string = DEFAULT_DOCUMENT_STORAGE_KEY,
  onWrite?: (result: StorageWriteResult) => void,
): () => void {
  return store.subscribe((snapshot, event) => {
    if (event.type === 'transaction_applied' || event.type === 'reset') {
      // 先写再上报: 不能写成 onWrite?.(写入), 否则没有回调时连写入都会被跳过
      const result = saveDocumentWithResult(storage, snapshot.document, key)
      onWrite?.(result)
    }
  })
}
