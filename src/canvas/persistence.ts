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
 *
 * 底层序列化、schemaVersion 校验与损坏兜底由 shared/persistence.ts 承担,
 * 本文件只做装配, 不重复实现校验逻辑。
 */

import type { CanvasStore } from '../shared/store'
import { createEmptyCanvasDocument } from '../shared/element'
import {
  type NamespaceStorageService,
  DEFAULT_DOCUMENT_STORAGE_KEY,
  loadDocumentFromStorage,
  saveDocumentToStorage,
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
  const raw = storage.getItem<string>('canvas', key)
  if (raw === null) {
    return { restored: false }
  }

  const { document, warning } = loadDocumentFromStorage(storage, key)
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

/**
 * 挂接自动保存: 事务应用或画布重置后将文档写入存储(单键)
 * @returns 取消挂接函数
 */
export function attachPersistenceSaver(
  store: CanvasStore,
  storage: NamespaceStorageService,
  key: string = DEFAULT_DOCUMENT_STORAGE_KEY,
): () => void {
  return store.subscribe((snapshot, event) => {
    if (event.type === 'transaction_applied' || event.type === 'reset') {
      saveDocumentToStorage(storage, snapshot.document, key)
    }
  })
}
