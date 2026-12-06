/**
 * 保存状态(issue #159)
 *
 * 画布有三处本地写入: 画布文档(单键)、会话列表(所有画布)、当前画布的待发送队列。
 * 这里把三处写入的结果汇成一个状态, 顶栏照它显示, 不再是一段写死的「已自动保存」。
 *
 * - saved        最新改动都已写入本机
 * - saving       有写入正在进行(localStorage 是同步写入, 通常在同一段调用内就结束)
 * - failed       最近一次写入没有生效, 之后的写入仍可能成功 —— 可以重试
 * - unavailable  本地存储整体不可用, 本次打开页面期间的改动都不会保存
 */

import { type StorageWriteResult, STORAGE_UNAVAILABLE_REASON } from '../canvas/persistence'

export type SaveStatusKind = 'saving' | 'saved' | 'failed' | 'unavailable'

export interface SaveStatus {
  readonly kind: SaveStatusKind
  /** failed / unavailable 时给用户看的原因 */
  readonly reason?: string
  /** 打开页面之后产生的改动还没有全部写入本机 */
  readonly unsavedChanges: boolean
}

/** 三处本地写入, 各自记住最近一次写入的结果 */
export type SaveChannel = 'document' | 'sessions' | 'prompts'

/** 一次上报引起的状态跃迁: 只有这些时刻需要弹全局轻提示, 连续失败不重复打扰 */
export type SaveStatusTransition = 'none' | 'broken' | 'recovered'

type TransitionListener = (transition: SaveStatusTransition, status: SaveStatus) => void

export const SAVED_STATUS: SaveStatus = { kind: 'saved', unsavedChanges: false }

/** 打开页面时就发现本地存储不可用: 之后整个页面期间都按不可用显示 */
export function unavailableSaveStatus(reason: string = STORAGE_UNAVAILABLE_REASON): SaveStatus {
  return { kind: 'unavailable', reason, unsavedChanges: false }
}

const SEVERITY: Record<SaveStatusKind, number> = {
  saved: 0,
  saving: 1,
  failed: 2,
  unavailable: 3,
}

/** 写入函数意外抛出时的兜底原因: 只说明这次没保存, 不把异常细节展示给用户 */
const THROWN_WHILE_SAVING_REASON = '画布保存时出错'

function isBroken(status: SaveStatus): boolean {
  return status.kind === 'failed' || status.kind === 'unavailable'
}

function sameStatus(left: SaveStatus, right: SaveStatus): boolean {
  return (
    left.kind === right.kind &&
    left.reason === right.reason &&
    left.unsavedChanges === right.unsavedChanges
  )
}

/**
 * 保存状态的汇合点: 一个可订阅的外部状态源, 与界面框架无关。
 *
 * 每处本地写入都经 run 上报; 状态对象在内容不变时保持同一个引用,
 * 可直接作为 useSyncExternalStore 的快照, 不会引起多余的重渲染。
 */
export class SaveStatusTracker {
  private readonly latest = new Map<SaveChannel, StorageWriteResult>()
  private readonly pending = new Set<SaveChannel>()
  private readonly unsaved = new Map<SaveChannel, boolean>()
  private readonly lastPayload = new Map<SaveChannel, unknown>()
  private readonly statusListeners = new Set<() => void>()
  private readonly transitionListeners = new Set<TransitionListener>()
  private readonly unavailableAtStartup: boolean
  private armed = false
  private status: SaveStatus

  constructor(initial: SaveStatus = SAVED_STATUS) {
    this.status = initial
    this.unavailableAtStartup = initial.kind === 'unavailable'
  }

  /** 供 useSyncExternalStore 订阅状态变化 */
  subscribe = (listener: () => void): (() => void) => {
    this.statusListeners.add(listener)
    return () => {
      this.statusListeners.delete(listener)
    }
  }

  /**
   * 读取当前状态。
   * 快照按需重新汇合: 写入进行期间(尚未上报结果)读到的是「保存中」,
   * 内容不变时保持同一个引用。写入是同步的, 这一段只对同一段调用内的读取者可见,
   * 订阅者只在上报之后被通知, 不会为它多重渲染一次。
   */
  getSnapshot = (): SaveStatus => {
    const next = this.aggregate()
    if (!sameStatus(this.status, next)) this.status = next
    return this.status
  }

  /** 订阅状态跃迁(变坏 / 恢复), 用来弹一次性的全局轻提示 */
  onTransition = (listener: TransitionListener): (() => void) => {
    this.transitionListeners.add(listener)
    return () => {
      this.transitionListeners.delete(listener)
    }
  }

  /**
   * 打开页面时的首轮写入结束后调用。
   * 那一轮写的是刚读出来的内容, 不是新的改动: 即使没写进去也没有数据处于风险中,
   * 不该因此弹出离开确认; 此后的写入才代表用户产生的改动。
   */
  arm(): void {
    this.armed = true
  }

  /**
   * 执行一次写入并上报结果; 写入函数自身抛出的异常也按失败上报, 不向外抛。
   * 写入进行期间状态为「保存中」—— localStorage 是同步写入, 这一段通常在同一次调用内结束。
   */
  run(channel: SaveChannel, payload: unknown, write: () => StorageWriteResult): StorageWriteResult {
    let result: StorageWriteResult
    this.pending.add(channel)
    try {
      result = write()
    } catch {
      result = { ok: false, kind: 'failed', reason: THROWN_WHILE_SAVING_REASON }
    }
    this.report(channel, result, payload)
    return result
  }

  /** 上报一处已经算出的写入结果 */
  report(channel: SaveChannel, result: StorageWriteResult, payload: unknown): SaveStatusTransition {
    // 同一份内存状态被重复上报(如开发模式下副作用重跑)不算新的改动
    if (this.armed && payload !== this.lastPayload.get(channel)) {
      this.unsaved.set(channel, true)
    }
    this.lastPayload.set(channel, payload)
    if (result.ok) this.unsaved.set(channel, false)
    this.pending.delete(channel)
    this.latest.set(channel, result)
    return this.refresh()
  }

  private refresh(): SaveStatusTransition {
    const previous = this.status
    const next = this.getSnapshot()
    const transition: SaveStatusTransition = !isBroken(previous)
      ? isBroken(next)
        ? 'broken'
        : 'none'
      : next.kind === 'saved'
        ? 'recovered'
        : 'none'
    if (previous !== next) {
      for (const listener of this.statusListeners) listener()
    }
    if (transition !== 'none') {
      for (const listener of this.transitionListeners) listener(transition, next)
    }
    return transition
  }

  private aggregate(): SaveStatus {
    let kind: SaveStatusKind = 'saved'
    let reason: string | undefined
    for (const result of this.latest.values()) {
      const candidate: SaveStatusKind = result.ok ? 'saved' : result.kind
      if (SEVERITY[candidate] > SEVERITY[kind]) {
        kind = candidate
        reason = result.ok ? undefined : result.reason
      }
    }
    if (this.pending.size > 0 && SEVERITY.saving > SEVERITY[kind]) kind = 'saving'
    // 打开页面时就不可用的本地存储在这次页面期间不会恢复, 始终如实提示「当前不会保存」
    if (this.unavailableAtStartup) {
      kind = 'unavailable'
      reason = STORAGE_UNAVAILABLE_REASON
    }
    let unsavedChanges = false
    for (const flag of this.unsaved.values()) {
      if (flag) unsavedChanges = true
    }
    return reason === undefined ? { kind, unsavedChanges } : { kind, reason, unsavedChanges }
  }
}

/* ----------------------------- 界面文案 ----------------------------- */

/** 顶栏状态标签 */
export function saveStatusLabel(status: SaveStatus): string {
  switch (status.kind) {
    case 'saving':
      return '保存中…'
    case 'saved':
      return '已自动保存'
    case 'failed':
      return '保存失败'
    case 'unavailable':
      return '当前不会保存'
  }
}

/** 顶栏状态文字: 保存失败或不会保存时带上原因 */
export function saveStatusText(status: SaveStatus): string {
  return status.kind === 'saved' || status.kind === 'saving' || status.reason === undefined
    ? saveStatusLabel(status)
    : `${saveStatusLabel(status)}：${status.reason}`
}

/** 顶栏状态的悬停提示: 说明现在该怎么办 */
export function saveStatusTitle(status: SaveStatus): string | undefined {
  if (status.kind === 'failed') {
    return '最新改动还没有写入本机。可点「重试」再次保存，或先点「导出备份」把当前画布下载成文件；恢复前请不要刷新或关闭页面。'
  }
  if (status.kind === 'unavailable') {
    return '可能是隐私模式或站点数据被拦截，本次编辑只在当前页面内有效。可点「导出备份」把当前画布下载成文件。'
  }
  return undefined
}

/** 全局轻提示: 成功与失败两态 */
export interface SaveNotice {
  readonly kind: 'ok' | 'error'
  readonly text: string
}

/** 保存出问题时弹的全局轻提示: 说明原因, 并指明顶栏上的自救入口 */
export function saveBrokenNotice(status: SaveStatus): SaveNotice {
  if (status.kind === 'unavailable') {
    return {
      kind: 'error',
      text: '浏览器本地存储不可用，当前不会保存画布的改动，可点顶栏「导出备份」',
    }
  }
  return {
    kind: 'error',
    text: `画布保存失败：${status.reason ?? '原因未知'}。可点顶栏「重试」，或先点「导出备份」`,
  }
}

/** 保存恢复正常时的全局轻提示 */
export const SAVE_RECOVERED_NOTICE: SaveNotice = { kind: 'ok', text: '画布已重新保存到本机' }

/** Ctrl/Cmd+S 在保存正常时的轻提示文案(issue #157 的约定) */
export const AUTOSAVE_TOAST_TEXT = '画布已自动保存'
const AUTOSAVE_SAVING_TOAST_TEXT = '画布正在保存…'

/**
 * Ctrl/Cmd+S 的提示跟随真实保存状态(issue #159)。
 * 保存失败时不走这里: 调用方先重试一次, 再按重试的结果播报。
 */
export function saveShortcutToast(status: SaveStatus):
  | { readonly channel: 'workbench'; readonly text: string }
  | {
      readonly channel: 'global'
      readonly notice: SaveNotice
    } {
  if (status.kind === 'saved') return { channel: 'workbench', text: AUTOSAVE_TOAST_TEXT }
  if (status.kind === 'saving') {
    return { channel: 'workbench', text: AUTOSAVE_SAVING_TOAST_TEXT }
  }
  return { channel: 'global', notice: saveBrokenNotice(status) }
}

/** 是否需要「重试」入口: 本地存储整体不可用时重试没有意义, 只留导出备份 */
export function canRetrySave(status: SaveStatus): boolean {
  return status.kind === 'failed'
}

/** 保存失败或不会保存期间提供「导出备份」 */
export function canExportBackup(status: SaveStatus): boolean {
  return isBroken(status)
}

/** 是否需要离开确认: 有还没写入本机的改动, 且现在确实存不进去 */
export function needsLeaveConfirmation(status: SaveStatus): boolean {
  return status.unsavedChanges && isBroken(status)
}
