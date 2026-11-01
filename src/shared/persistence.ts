/**
 * 分键持久化与命名空间存储服务规范(D6, D12, spec)
 *
 * 规范依据: openspec/changes/m0-foundation/specs/canvas-store/spec.md
 * 设计依据: openspec/changes/m0-foundation/design.md (D6, D12)
 * 职责归属: 成员 A (画布引擎与协同通道)
 *
 * 核心约束:
 * 1. 分键存储: 画布文档与执行记录分键存储 (D6)
 * 2. 命名空间服务: A 提供命名空间存储服务, B/C 自行持有其记录结构, A 不反向依赖 B/C 内部结构 (D12)
 * 3. 执行记录上限: 执行记录设条数上限, 达到上限按 FIFO 淘汰最早记录 (spec)
 * 4. 损坏数据兜底: 损坏数据给出明确提示并以安全回退恢复, 画布保持可用 (spec)
 */

import {
  type CanvasDocument,
  createEmptyCanvasDocument,
  deserializeCanvasDocument,
  serializeCanvasDocument,
} from './element.js'

/** 默认执行记录存储上限 (条) */
export const DEFAULT_MAX_JOURNAL_ENTRIES = 50

/** 画布文档在 LocalStorage 中的默认键名 */
export const DEFAULT_DOCUMENT_STORAGE_KEY = 'agentic_canvas_doc'

/** 执行历史日志在 LocalStorage 中的默认键名 */
export const DEFAULT_JOURNAL_STORAGE_KEY = 'agentic_canvas_journal'

/**
 * 命名空间隔离存储服务接口 (D12)
 *
 * 读取有两层语义, 调用方按自己的数据格式选择:
 * - getRawItem: 原始文本, 不解析内容。键不存在返回 null, 内容损坏原样返回。
 *   需要自己判定损坏的调用方(画布文档恢复)走这里。
 * - getItem: 类型化便捷层, 内容无法解析时抛出错误而非返回 null ——
 *   返回 null 会把损坏数据伪装成键不存在, 让损坏在无人察觉的情况下被丢弃。
 */
export interface NamespaceStorageService {
  /** 读取原始文本; 键不存在返回 null, 不解析内容 */
  getRawItem(namespace: string, key: string): string | null
  /** 以原始文本写入, 不再序列化 */
  setRawItem(namespace: string, key: string, raw: string): void
  /**
   * 读取并解析 JSON
   * @throws {Error} 内容存在但无法解析为 JSON 时抛出, 错误信息包含命名空间与键名
   */
  getItem<T>(namespace: string, key: string): T | null
  /** 序列化为 JSON 后写入 */
  setItem<T>(namespace: string, key: string, value: T): void
  /** 移除指定命名空间下的数据 */
  removeItem(namespace: string, key: string): void
  /** 清空指定命名空间下的全部数据 */
  clearNamespace(namespace: string): void
}

/**
 * 内存存储后端 (用于单元测试与无 DOM 环境)
 */
export class MemoryStorageAdapter implements NamespaceStorageService {
  private readonly store = new Map<string, string>()

  private toFullKey(namespace: string, key: string): string {
    return `${namespace}::${key}`
  }

  getRawItem(namespace: string, key: string): string | null {
    const raw = this.store.get(this.toFullKey(namespace, key))
    return raw === undefined ? null : raw
  }

  setRawItem(namespace: string, key: string, raw: string): void {
    this.store.set(this.toFullKey(namespace, key), raw)
  }

  getItem<T>(namespace: string, key: string): T | null {
    const raw = this.getRawItem(namespace, key)
    if (raw === null) return null
    try {
      return JSON.parse(raw) as T
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      throw new Error(`存储内容无法解析 (命名空间 "${namespace}", 键 "${key}"): ${reason}`)
    }
  }

  setItem<T>(namespace: string, key: string, value: T): void {
    this.setRawItem(namespace, key, JSON.stringify(value))
  }

  removeItem(namespace: string, key: string): void {
    this.store.delete(this.toFullKey(namespace, key))
  }

  clearNamespace(namespace: string): void {
    const prefix = `${namespace}::`
    for (const k of Array.from(this.store.keys())) {
      if (k.startsWith(prefix)) {
        this.store.delete(k)
      }
    }
  }
}

/** 浏览器 Storage 的最小抽象接口, 避免 Node 环境缺少 DOM 类型报错 */
export interface StorageLike {
  readonly length: number
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
  key(index: number): string | null
}

/**
 * 符合 StorageLike 形状的最小内存后端 (审查整改 4.1 测试发现)
 * 注意: 不能直接用 MemoryStorageAdapter 降级 —— 它是命名空间三参接口, 与 StorageLike 形状不匹配,
 * 旧实现 `as unknown as StorageLike` 强转后 setItem/getItem 参数错位, 降级路径完全不可用
 */
class InMemoryStorageLike implements StorageLike {
  private readonly map = new Map<string, string>()

  get length(): number {
    return this.map.size
  }

  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) as string) : null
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

/**
 * 基于 localStorage 的命名空间存储适配器 (支持浏览器环境与安全降级)
 */
export class LocalStorageNamespaceAdapter implements NamespaceStorageService {
  private readonly storage: StorageLike

  constructor(storage?: StorageLike) {
    if (storage) {
      this.storage = storage
    } else if (
      typeof globalThis !== 'undefined' &&
      'localStorage' in globalThis &&
      globalThis.localStorage
    ) {
      this.storage = globalThis.localStorage as unknown as StorageLike
    } else {
      // 无可用 localStorage 时降级为内存后端 (接口形状必须与 StorageLike 一致, 见 InMemoryStorageLike 注释)
      this.storage = new InMemoryStorageLike()
    }
  }

  private toFullKey(namespace: string, key: string): string {
    return `ac::${namespace}::${key}`
  }

  getRawItem(namespace: string, key: string): string | null {
    try {
      return this.storage.getItem(this.toFullKey(namespace, key))
    } catch {
      // 存储不可用 (如隐私模式禁用 localStorage) 时按无数据处理, 与内容损坏区分
      return null
    }
  }

  setRawItem(namespace: string, key: string, raw: string): void {
    try {
      this.storage.setItem(this.toFullKey(namespace, key), raw)
    } catch {
      // 容错: 存储配额超出时不崩溃
    }
  }

  getItem<T>(namespace: string, key: string): T | null {
    const raw = this.getRawItem(namespace, key)
    if (raw === null) return null
    try {
      return JSON.parse(raw) as T
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      throw new Error(`存储内容无法解析 (命名空间 "${namespace}", 键 "${key}"): ${reason}`)
    }
  }

  setItem<T>(namespace: string, key: string, value: T): void {
    this.setRawItem(namespace, key, JSON.stringify(value))
  }

  removeItem(namespace: string, key: string): void {
    try {
      this.storage.removeItem(this.toFullKey(namespace, key))
    } catch {
      // 容错
    }
  }

  clearNamespace(namespace: string): void {
    try {
      const prefix = `ac::${namespace}::`
      const keysToRemove: string[] = []
      for (let i = 0; i < this.storage.length; i++) {
        const key = this.storage.key(i)
        if (key && key.startsWith(prefix)) {
          keysToRemove.push(key)
        }
      }
      for (const k of keysToRemove) {
        this.storage.removeItem(k)
      }
    } catch {
      // 容错
    }
  }
}

/**
 * 带容量上限的执行记录追加助手 (spec: 执行记录条数上限)
 */
export function appendJournalWithLimit<T>(
  existingList: readonly T[],
  newEntry: T,
  maxEntries: number = DEFAULT_MAX_JOURNAL_ENTRIES,
): T[] {
  const nextList = [...existingList, newEntry]
  if (nextList.length > maxEntries) {
    return nextList.slice(nextList.length - maxEntries)
  }
  return nextList
}

/**
 * 保存画布文档到存储
 * 文档键内保存的就是文档序列化文本本身, 恢复时由同一份文本判定是否损坏
 */
export function saveDocumentToStorage(
  storage: NamespaceStorageService,
  doc: CanvasDocument,
  key: string = DEFAULT_DOCUMENT_STORAGE_KEY,
): void {
  storage.setRawItem('canvas', key, serializeCanvasDocument(doc))
}

/**
 * 从存储中加载画布文档 (带损坏兜底与空文档回退, 保证画布不崩溃)
 *
 * `found` 区分「存储中没有文档」与「有文档但损坏」: 后者必须给出 warning,
 * 否则用户无法区分画布本来就空与数据坏了被丢弃。
 */
export function loadDocumentFromStorage(
  storage: NamespaceStorageService,
  key: string = DEFAULT_DOCUMENT_STORAGE_KEY,
): { document: CanvasDocument; found: boolean; warning?: string } {
  // 经原始文本入口读取: 必须拿到损坏内容本身, 才能由反序列化校验给出可读原因
  const raw = storage.getRawItem('canvas', key)
  if (raw === null) {
    return { document: createEmptyCanvasDocument(), found: false }
  }

  const result = deserializeCanvasDocument(raw)
  if (result.ok) {
    return { document: result.document, found: true }
  }

  return {
    document: result.fallbackDocument,
    found: true,
    warning: result.error,
  }
}
