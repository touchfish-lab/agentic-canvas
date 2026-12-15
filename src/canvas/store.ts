/**
 * 画布 Headless Store 实现(任务 2.3, 5.1~5.4, D3, D8, D9, D12, D13)
 *
 * 规范依据: openspec/changes/m0-foundation/specs/canvas-store/spec.md
 * 设计依据: openspec/changes/m0-foundation/design.md (D3, D8, D9, D12, D13)
 * 职责归属: 成员 A (画布引擎与协同通道)
 *
 * 核心实现要点:
 * 1. 事务唯一写入路径 (5.1, D9): 归因必填字段校验, 缺失即拒绝
 * 2. 事务原子性 (5.2): 操作在草稿态批次执行, 任一失败整体回滚
 * 3. 结构不变量检查 (5.3): 提交前检查连线两端存在性, 悬挂引用整体拒绝
 * 4. 快照读取与事件订阅 (5.4): 同步快照读取与变更监听
 * 5. 瞬态状态 (D13): highlight/focus 用于对话面板元素定位与高亮
 * 6. connector 级联删除 (2.4, D8): 删除元素时相连 connector 自动级联清理
 */

import { createStore, type StoreApi } from 'zustand/vanilla'
import {
  type CanvasDocument,
  type CanvasElement,
  createEmptyCanvasDocument,
  isConnectorElement,
} from '../shared/element'
import {
  type AttributedTransaction,
  type CanvasOperation,
  validateTransactionAttribution,
} from '../shared/transaction'
import type {
  CanvasResetOptions,
  CanvasStore,
  CanvasStoreEvent,
  CanvasStoreListener,
  CanvasStoreSnapshot,
  TransactionApplyResult,
} from '../shared/store'
import { StoreAttributionError, StoreOperationError } from './errors'
import { checkStructureInvariants } from './invariants'

const BASE_PATCH_KEYS = ['id', 'type', 'position', 'size', 'style', 'sceneId'] as const

/** 审查整改 5.4: update 操作按元素类型限制允许写入的顶层补丁字段, 防止未知属性或跨类型属性注入 */
const ALLOWED_PATCH_KEYS: Readonly<Record<CanvasElement['type'], ReadonlySet<string>>> = {
  text: new Set([...BASE_PATCH_KEYS, 'text']),
  shape: new Set([...BASE_PATCH_KEYS, 'shapeKind', 'text']),
  image: new Set([...BASE_PATCH_KEYS, 'src', 'alt']),
  connector: new Set([...BASE_PATCH_KEYS, 'fromId', 'toId', 'fromAnchor', 'toAnchor', 'text']),
  scene: new Set([...BASE_PATCH_KEYS, 'template', 'spec', 'title']),
}

function retainExisting(ids: readonly string[], doc: CanvasDocument) {
  const exists = (id: string) => Object.hasOwn(doc.elements, id)
  return ids.every(exists) ? ids : ids.filter(exists)
}
/** Store 内部状态 */
interface InternalStoreState {
  document: CanvasDocument
  selectedIds: readonly string[]
  highlightedIds: readonly string[]
  focusedId: string | null
  transactions: readonly AttributedTransaction[]
}

/**
 * 递归冻结纯数据对象 (审查整改 3.2: 快照深层只读保护)
 * 元素及其嵌套 position/size/style 均为可 JSON 序列化的普通对象, 递归深度可控
 */
function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const key of Object.keys(value)) {
      deepFreeze((value as Record<string, unknown>)[key])
    }
  }
  return value
}

/**
 * 生成深层冻结的画布文档 (审查整改 3.2)
 * 文档对象、元素字典、每个元素及其嵌套字段全部只读, 杜绝调用方就地篡改快照内容
 */
function freezeDocument(doc: CanvasDocument): CanvasDocument {
  const elements = { ...doc.elements }
  for (const id of Object.keys(elements)) {
    deepFreeze(elements[id])
  }
  return Object.freeze({ ...doc, elements: Object.freeze(elements) })
}

/**
 * 画布 Store 具体实现类 (Headless, 零 DOM 依赖, vitest 直接驱动)
 */
export class CanvasStoreImpl implements CanvasStore {
  private readonly zustandStore: StoreApi<InternalStoreState>
  private readonly listeners = new Set<CanvasStoreListener>()

  constructor(initialDocument?: CanvasDocument) {
    const source = initialDocument ?? createEmptyCanvasDocument()
    // 审查整改 3.1 补齐: 构造函数与 reset 同为文档注入入口, 同样强制结构不变量校验
    checkStructureInvariants(source.elements)
    const doc = freezeDocument(source)
    this.zustandStore = createStore<InternalStoreState>(() => ({
      document: doc,
      selectedIds: [],
      highlightedIds: [],
      focusedId: null,
      transactions: [],
    }))
  }

  /** 获取当前不可变快照 (5.4) */
  getSnapshot(): CanvasStoreSnapshot {
    // Zustand 每次 setState 都创建新状态，直接复用同一版本的只读快照。
    return Object.freeze(this.zustandStore.getState())
  }

  /** 获取当前文档 */
  getDocument(): CanvasDocument {
    return this.zustandStore.getState().document
  }

  /**
   * 提交归因事务 (5.1~5.3, D9)
   * 步骤:
   * 1. 归因字段校验: origin, actorId, episode, id, hlc 完整性 (5.1)
   * 2. 创建元素草稿, 批次应用操作 (5.2)
   * 3. 级联删除相连 connector, 避免残留悬挂引用 (2.4)
   * 4. 提交前进行结构不变量检查 (5.3)
   * 5. 原子提交状态并通知订阅者 (5.4)
   *
   * 所有权约定 (审查整改 3.2): 提交成功后, 事务中 create/update 传入的元素对象与
   * patch 嵌套对象会被 store 深层冻结并接管, 调用方不得在提交后继续复用或修改同一对象
   */
  applyTransaction(tx: AttributedTransaction): TransactionApplyResult {
    // 1. 归因字段严格校验 (5.1)
    const attributionCheck = validateTransactionAttribution(tx)
    if (!attributionCheck.ok) {
      throw new StoreAttributionError(attributionCheck.error ?? '事务归因字段校验失败')
    }

    const currentState = this.zustandStore.getState()
    const draftElements: Record<string, CanvasElement> = { ...currentState.document.elements }
    const affectedIds = new Set<string>()
    // 审查整改 3.3: 记录本事务内已删除(显式或级联)的元素 ID, 供后续删除操作幂等判定
    const removedInTx = new Set<string>()
    // 记录本事务内发生子元素删除的场景 ID：事务全部操作结束后若该场景已无任何子元素，则自动清理空场景框
    const touchedSceneIds = new Set<string>()

    // 2. 批次执行操作 (草稿态执行, 遇到任何异常直接抛出, 状态不变保证原子性 5.2)
    for (const op of tx.operations) {
      this.applyOperation(op, draftElements, affectedIds, removedInTx, touchedSceneIds)
    }

    // 2.5 清理因全部子元素被删而变成空壳的 scene（同事务先删后建的 reflow_scene 仍有子元素，不会误删）
    if (touchedSceneIds.size > 0) {
      const remainingChildScenes = new Set<string>()
      for (const elem of Object.values(draftElements)) {
        const sid = (elem as { sceneId?: string }).sceneId
        if (typeof sid === 'string' && sid !== '') remainingChildScenes.add(sid)
      }
      for (const sceneId of touchedSceneIds) {
        if (draftElements[sceneId]?.type === 'scene' && !remainingChildScenes.has(sceneId)) {
          delete draftElements[sceneId]
          removedInTx.add(sceneId)
          affectedIds.add(sceneId)
          for (const [key, elem] of Object.entries(draftElements)) {
            if (isConnectorElement(elem) && (elem.fromId === sceneId || elem.toId === sceneId)) {
              delete draftElements[key]
              removedInTx.add(key)
              affectedIds.add(key)
            }
          }
        }
      }
    }

    // 3. 结构不变量严格校验 (5.3)
    checkStructureInvariants(draftElements)

    // 4. 全部校验通过, 原子生效新状态 (深层冻结, 审查整改 3.2)
    const now = Date.now()
    const nextDoc: CanvasDocument = freezeDocument({
      ...currentState.document,
      elements: draftElements,
      updatedAt: now,
    })
    const nextTransactions = [...currentState.transactions, tx]

    this.zustandStore.setState({
      document: nextDoc,
      transactions: nextTransactions,
      selectedIds: retainExisting(currentState.selectedIds, nextDoc),
      highlightedIds: retainExisting(currentState.highlightedIds, nextDoc),
      focusedId:
        currentState.focusedId !== null && Object.hasOwn(nextDoc.elements, currentState.focusedId)
          ? currentState.focusedId
          : null,
    })

    const snapshot = this.getSnapshot()
    const event: CanvasStoreEvent = {
      type: 'transaction_applied',
      snapshot,
      transaction: tx,
      timestamp: now,
    }

    this.emitEvent(snapshot, event)

    return {
      transactionId: tx.id,
      affectedIds: Array.from(affectedIds),
    }
  }

  /** 兼容成员 C ToolStorePort 端口 (D9) */
  apply(tx: AttributedTransaction): { transactionId: string } {
    const res = this.applyTransaction(tx)
    return { transactionId: res.transactionId }
  }

  /**
   * 单个操作在草稿中的应用逻辑 (含级联删除与基本合法性校验)
   * @param removedInTx 本事务内已被删除的元素 ID 集合 (审查整改 3.3 幂等判定依据)
   */
  private applyOperation(
    op: CanvasOperation,
    draft: Record<string, CanvasElement>,
    affected: Set<string>,
    removedInTx: Set<string>,
    touchedSceneIds: Set<string>,
  ): void {
    switch (op.kind) {
      case 'create': {
        const rawElem = op.element as Partial<CanvasElement>
        if (!rawElem || typeof rawElem !== 'object') {
          throw new StoreOperationError('创建操作失败: element 必须是非空对象')
        }
        if (!rawElem.id || typeof rawElem.id !== 'string') {
          throw new StoreOperationError('创建操作失败: 元素必须包含有效的 "id"')
        }
        if (
          !rawElem.type ||
          (rawElem.type !== 'text' &&
            rawElem.type !== 'shape' &&
            rawElem.type !== 'image' &&
            rawElem.type !== 'scene' &&
            rawElem.type !== 'connector')
        ) {
          throw new StoreOperationError(`创建操作失败: 元素 type "${String(rawElem.type)}" 非法`)
        }
        if (draft[rawElem.id]) {
          throw new StoreOperationError(
            `创建操作失败: 元素 ID "${rawElem.id}" 已存在, 禁止重复创建`,
          )
        }

        // 类型特异性校验
        if (rawElem.type === 'text' && typeof rawElem.text !== 'string') {
          throw new StoreOperationError(`创建文本元素失败: "text" 字段必填且必须为字符串`)
        }
        if (rawElem.type === 'shape' && typeof rawElem.text !== 'string') {
          throw new StoreOperationError(`创建图形元素失败: "text" 字段必填且必须为字符串`)
        }
        if (rawElem.type === 'image' && (typeof rawElem.src !== 'string' || rawElem.src === '')) {
          throw new StoreOperationError(`创建图片元素失败: "src" 字段必填且必须是非空字符串`)
        }
        if (rawElem.type === 'scene') {
          const scene = rawElem as { template?: unknown; spec?: unknown; title?: unknown }
          if (typeof scene.template !== 'string' || scene.template === '') {
            throw new StoreOperationError('创建场景元素失败: "template" 必须是非空字符串')
          }
          if (!scene.spec || typeof scene.spec !== 'object' || Array.isArray(scene.spec)) {
            throw new StoreOperationError('创建场景元素失败: "spec" 必须是对象')
          }
          if (typeof scene.title !== 'string') {
            throw new StoreOperationError('创建场景元素失败: "title" 必须是字符串')
          }
        }
        if (rawElem.type === 'connector') {
          if (!rawElem.fromId || typeof rawElem.fromId !== 'string') {
            throw new StoreOperationError('创建连线失败: 缺少有效的 "fromId"')
          }
          if (!rawElem.toId || typeof rawElem.toId !== 'string') {
            throw new StoreOperationError('创建连线失败: 缺少有效的 "toId"')
          }
        }

        draft[rawElem.id] = rawElem as CanvasElement
        affected.add(rawElem.id)
        break
      }

      case 'update': {
        if (!op.elementId || typeof op.elementId !== 'string') {
          throw new StoreOperationError('更新操作失败: 缺少目标 elementId')
        }
        const existing = draft[op.elementId]
        if (!existing) {
          throw new StoreOperationError(`更新操作失败: 未找到目标元素 "${op.elementId}"`)
        }
        const patch = op.patch as Partial<CanvasElement>
        if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
          throw new StoreOperationError('更新操作失败: patch 必须是非空对象')
        }
        if (patch.id !== undefined && patch.id !== op.elementId) {
          throw new StoreOperationError(
            `更新操作失败: 禁止修改元素 ID ("${op.elementId}" -> "${patch.id}")`,
          )
        }
        if (patch.type !== undefined && patch.type !== existing.type) {
          throw new StoreOperationError(
            `更新操作失败: 禁止修改元素类型 ("${existing.type}" -> "${patch.type}")`,
          )
        }
        const allowedKeys = ALLOWED_PATCH_KEYS[existing.type]
        for (const key of Object.keys(patch)) {
          if (!allowedKeys.has(key)) {
            throw new StoreOperationError(
              `更新操作失败: 元素 "${op.elementId}" (${existing.type}) 不允许补丁字段 "${key}"`,
            )
          }
        }

        // 浅合并并更新草稿;补丁显式传 undefined 时移除对应可选字段以便撤销清除新增属性
        const nextElement = {
          ...existing,
          ...patch,
        } as unknown as Record<string, unknown>
        for (const [key, value] of Object.entries(patch)) {
          // undefined 与空字符串哨兵都表示移除可选字段(后者可经 JSON 协同事务流保留)
          if (value === undefined || (key === 'sceneId' && value === '')) {
            delete nextElement[key]
          }
        }
        draft[op.elementId] = nextElement as unknown as CanvasElement

        affected.add(op.elementId)
        break
      }

      case 'delete': {
        if (!op.elementId || typeof op.elementId !== 'string') {
          throw new StoreOperationError('删除操作失败: 缺少目标 elementId')
        }
        if (!draft[op.elementId]) {
          // 审查整改 3.3: 目标已被本事务前置操作(显式或级联)删除时, 幂等跳过而非拒绝整个事务
          if (removedInTx.has(op.elementId)) {
            break
          }
          throw new StoreOperationError(`删除操作失败: 未找到待删除元素 "${op.elementId}"`)
        }

        const removed = draft[op.elementId]
        delete draft[op.elementId]
        removedInTx.add(op.elementId)
        affected.add(op.elementId)
        const removedIds = new Set<string>([op.elementId])
        const removedParentSceneId = (removed as { sceneId?: string }).sceneId
        if (typeof removedParentSceneId === 'string' && removedParentSceneId !== '') {
          touchedSceneIds.add(removedParentSceneId)
        }

        // 删除 scene 时级联删除其子元素;子元素上的 connector 随后统一清理
        if (removed.type === 'scene') {
          for (const [key, element] of Object.entries(draft)) {
            const sceneId = (element as { sceneId?: string }).sceneId
            if (sceneId === op.elementId) {
              delete draft[key]
              removedInTx.add(key)
              affected.add(key)
              removedIds.add(key)
            }
          }
        }

        // 级联删除引用被删元素(含 scene 子元素)的 connector (2.4, D8)
        for (const [key, elem] of Object.entries(draft)) {
          if (isConnectorElement(elem)) {
            if (removedIds.has(elem.fromId) || removedIds.has(elem.toId)) {
              delete draft[key]
              removedInTx.add(key)
              affected.add(key)
            }
          }
        }
        break
      }

      default: {
        const unknownOp = op as { kind: string }
        throw new StoreOperationError(`不支持的操作类型: "${unknownOp.kind}"`)
      }
    }
  }

  /** 订阅状态变更 (5.4) */
  subscribe(listener: CanvasStoreListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /** 设置高亮瞬态状态 (D13) */
  setHighlight(ids: readonly string[]): void {
    const current = this.zustandStore.getState().highlightedIds
    if (current.length === ids.length && ids.every((id, index) => id === current[index])) return
    this.zustandStore.setState({ highlightedIds: Object.freeze([...ids]) })
    const snapshot = this.getSnapshot()
    this.emitEvent(snapshot, {
      type: 'transient_changed',
      snapshot,
      timestamp: Date.now(),
    })
  }

  /** 设置聚焦瞬态状态 (D13) */
  setFocus(id: string | null): void {
    if (this.zustandStore.getState().focusedId === id) return
    this.zustandStore.setState({ focusedId: id })
    const snapshot = this.getSnapshot()
    this.emitEvent(snapshot, {
      type: 'transient_changed',
      snapshot,
      timestamp: Date.now(),
    })
  }

  /** 设置选中元素集合 */
  setSelection(ids: readonly string[]): void {
    const current = this.zustandStore.getState().selectedIds
    if (current.length === ids.length && ids.every((id, index) => id === current[index])) return
    this.zustandStore.setState({ selectedIds: Object.freeze([...ids]) })
    const snapshot = this.getSnapshot()
    this.emitEvent(snapshot, {
      type: 'transient_changed',
      snapshot,
      timestamp: Date.now(),
    })
  }

  /** 清除所有瞬态状态 */
  clearTransientStates(): void {
    this.zustandStore.setState({ highlightedIds: [], focusedId: null })
    const snapshot = this.getSnapshot()
    this.emitEvent(snapshot, {
      type: 'transient_changed',
      snapshot,
      timestamp: Date.now(),
    })
  }

  /**
   * 重置画布文档状态
   * 审查整改 3.1: 注入文档必须先通过结构不变量校验, 非法数据拒绝进入; 合法文档同样深层冻结
   */
  reset(doc?: CanvasDocument, options: CanvasResetOptions = {}): void {
    const source = doc ?? createEmptyCanvasDocument()
    checkStructureInvariants(source.elements)
    const nextDoc = freezeDocument(source)
    this.zustandStore.setState({
      document: nextDoc,
      selectedIds: [],
      highlightedIds: [],
      focusedId: null,
      // 撤销/重做只回滚文档;transactions 是历史记录(Agent 上下文依赖它),不能被抹掉
      ...(options.keepTransactions === true ? {} : { transactions: [] }),
    })
    const snapshot = this.getSnapshot()
    this.emitEvent(snapshot, {
      type: 'reset',
      snapshot,
      timestamp: Date.now(),
    })
  }

  /**
   * 从持久化会话水合历史归因事务流(不触发文档修改,仅用于恢复归因与操作日志)。
   */
  replaceTransactions(transactions: readonly AttributedTransaction[]): void {
    const valid = transactions
      .filter((tx) => validateTransactionAttribution(tx).ok)
      .map((tx) => deepFreeze(JSON.parse(JSON.stringify(tx)) as AttributedTransaction))
    this.zustandStore.setState({ transactions: valid })
    const snapshot = this.getSnapshot()
    this.emitEvent(snapshot, {
      type: 'transient_changed',
      snapshot,
      timestamp: Date.now(),
    })
  }

  private emitEvent(snapshot: CanvasStoreSnapshot, event: CanvasStoreEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(snapshot, event)
      } catch (err) {
        console.error('CanvasStore listener execution error:', err)
      }
    }
  }
}

/** 工厂函数: 创建画布 Store 实例 */
export function createCanvasStore(initialDocument?: CanvasDocument): CanvasStore {
  return new CanvasStoreImpl(initialDocument)
}

/** 为画布 Store 水合持久化事务流(供会话切换与刷新恢复使用) */
export function hydrateStoreTransactions(
  store: CanvasStore,
  transactions: readonly AttributedTransaction[],
): void {
  if (store instanceof CanvasStoreImpl) {
    store.replaceTransactions(transactions)
  }
}
