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
 */
export interface NamespaceStorageService {
  /** 获取指定命名空间下的数据 */
  getItem<T>(namespace: string, key: string): T | null
  /** 写入指定命名空间下的数据 */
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

  getItem<T>(namespace: string, key: string): T | null {
    const raw = this.store.get(this.toFullKey(namespace, key))
    if (!raw) return null
    try {
      return JSON.parse(raw) as T
    } catch {
      return null
    }
  }

  setItem<T>(namespace: string, key: string, value: T): void {
    this.store.set(this.toFullKey(namespace, key), JSON.stringify(value))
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

  getItem<T>(namespace: string, key: string): T | null {
    try {
      const raw = this.storage.getItem(this.toFullKey(namespace, key))
      if (!raw) return null
      return JSON.parse(raw) as T
    } catch {
      return null
    }
  }

  setItem<T>(namespace: string, key: string, value: T): void {
    try {
      this.storage.setItem(this.toFullKey(namespace, key), JSON.stringify(value))
    } catch {
      // 容错: 存储配额超出时不崩溃
    }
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
 */
export function saveDocumentToStorage(
  storage: NamespaceStorageService,
  doc: CanvasDocument,
  key: string = DEFAULT_DOCUMENT_STORAGE_KEY,
): void {
  storage.setItem('canvas', key, serializeCanvasDocument(doc))
}

/**
 * 从存储中加载画布文档 (带损坏兜底与空文档回退, 保证画布不崩溃)
 */
export function loadDocumentFromStorage(
  storage: NamespaceStorageService,
  key: string = DEFAULT_DOCUMENT_STORAGE_KEY,
): { document: CanvasDocument; warning?: string } {
  const raw = storage.getItem<string>('canvas', key)
  if (!raw) {
    return { document: createEmptyCanvasDocument() }
  }

  const result = deserializeCanvasDocument(raw)
  if (result.ok) {
    return { document: result.document }
  }

  return {
    document: result.fallbackDocument,
    warning: result.error,
  }
}
