/**
 * 协同通道客户端控制器 (A6, D14, D15, D17, D18)
 *
 * 核心能力:
 * 1. 管理房间连接(`/ws/collab`)、自动重连与在线成员列表(`presence`)
 * 2. 监听本地 Store 的 `transaction_applied` 事件并向同房间广播(回环抑制避免二次重放)
 * 3. 接收远端 `tx` 与 `sync-snapshot`, 经 `ElementLwwTracker` 执行时钟推进与元素级 LWW 收敛
 * 4. 协同/单机降级开关(D18): 故障时自动进入 `degraded` 单机兜底状态, 绝不阻塞本地编辑与 Agent 执行
 */

import type { CanvasDocument } from '../../shared/element'
import { createId } from '../../shared/id'
import type { CanvasStore } from '../../shared/store'
import type { AttributedTransaction } from '../../shared/transaction'
import { localUserHlcClock, type LocalHlcClock } from '../interactions/userTransactions'
import { ElementLwwTracker } from './lww'
import type {
  CollabConnectionState,
  CollabMode,
  CollabPeer,
  CollabStatus,
  CollabStatusListener,
} from './types'

const COLLAB_MODE_STORAGE_KEY = 'ac::collab::mode::v1'
const COLLAB_PEER_STORAGE_KEY = 'ac::collab::peer::v1'

const PEER_COLORS = ['#38bdf8', '#a78bfa', '#34d399', '#fbbf24', '#f472b6', '#fb923c'] as const

/** 抽象最小 WebSocket 接口, 便于测试注入模拟或 Node 客户端连接 */
export interface WebSocketLike {
  readonly readyState: number
  onopen: ((event: unknown) => void) | null
  onmessage: ((event: { readonly data: unknown }) => void) | null
  onclose: ((event: unknown) => void) | null
  onerror: ((event: unknown) => void) | null
  send(data: string): void
  close(): void
}

export type WebSocketFactory = (url: string) => WebSocketLike

export interface CanvasCollabClientOptions {
  readonly store: CanvasStore
  readonly roomId: string
  readonly mode?: CollabMode
  readonly peer?: CollabPeer
  readonly clock?: LocalHlcClock
  readonly wsUrl?: string
  readonly webSocketFactory?: WebSocketFactory
  readonly reconnectDelayMs?: number
}

function hashColor(seed: string): string {
  let acc = 0
  for (let index = 0; index < seed.length; index += 1) {
    acc = (acc * 31 + seed.charCodeAt(index)) >>> 0
  }
  return PEER_COLORS[acc % PEER_COLORS.length] ?? '#38bdf8'
}

/** 读取或为当前浏览器标签页创建唯一协作者身份(存在 sessionStorage 以支持单机双标签页协同演示) */
export function loadOrCreateSessionPeer(): CollabPeer {
  try {
    const raw = window.sessionStorage?.getItem(COLLAB_PEER_STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<CollabPeer>
      if (
        typeof parsed.actorId === 'string' &&
        parsed.actorId.length > 0 &&
        typeof parsed.name === 'string' &&
        typeof parsed.color === 'string'
      ) {
        return { actorId: parsed.actorId, name: parsed.name, color: parsed.color }
      }
    }
  } catch {
    // 隐私模式或无 sessionStorage 时降级为内存身份
  }

  const short = createId('peer')
    .replace(/^peer[-_]?/, '')
    .slice(0, 4)
    .toUpperCase()
  const actorId = `peer-${short.toLowerCase()}`
  const peer: CollabPeer = {
    actorId,
    name: `协作者 ${short}`,
    color: hashColor(actorId),
  }

  try {
    window.sessionStorage?.setItem(COLLAB_PEER_STORAGE_KEY, JSON.stringify(peer))
  } catch {
    // 忽略存储写入异常
  }
  return peer
}

export function loadCollabModePreference(): CollabMode {
  try {
    const saved = window.localStorage?.getItem(COLLAB_MODE_STORAGE_KEY)
    return saved === 'collab' ? 'collab' : 'standalone'
  } catch {
    return 'standalone'
  }
}

export function saveCollabModePreference(mode: CollabMode): void {
  try {
    window.localStorage?.setItem(COLLAB_MODE_STORAGE_KEY, mode)
  } catch {
    // 忽略存储写入异常
  }
}

/**
 * 按优先级解析协同 WebSocket 连接地址:
 * 显式参数 `wsUrl` -> 环境变量 `VITE_COLLAB_WS_URL` -> 同源 `/ws/collab` 自动推导
 */
export function resolveCollabWsUrl(
  explicitWsUrl?: string,
  envWsUrl: string | undefined = import.meta.env.VITE_COLLAB_WS_URL,
): string {
  if (explicitWsUrl !== undefined && explicitWsUrl.trim() !== '') {
    return explicitWsUrl.trim()
  }
  if (typeof envWsUrl === 'string' && envWsUrl.trim() !== '') {
    return envWsUrl.trim()
  }
  if (typeof window === 'undefined' || !window.location?.host) {
    return 'ws://localhost:5173/ws/collab'
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${protocol}//${window.location.host}/ws/collab`
}

export class CanvasCollabClient {
  private readonly store: CanvasStore
  private readonly clock: LocalHlcClock
  private readonly lww = new ElementLwwTracker()
  private readonly wsUrl: string
  private readonly wsFactory: WebSocketFactory
  private readonly reconnectDelayMs: number
  private readonly listeners = new Set<CollabStatusListener>()
  private readonly unsubscribeStore: () => void

  private mode: CollabMode
  private state: CollabConnectionState
  private roomId: string
  private readonly selfPeer: CollabPeer
  private peers: readonly CollabPeer[] = []
  private lastError: string | undefined
  private socket: WebSocketLike | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private applyingRemote = false
  private disposed = false

  constructor(options: CanvasCollabClientOptions) {
    this.store = options.store
    this.roomId = options.roomId
    this.mode = options.mode ?? 'standalone'
    this.state = this.mode === 'collab' ? 'connecting' : 'standalone'
    this.selfPeer = options.peer ?? loadOrCreateSessionPeer()
    this.clock = options.clock ?? localUserHlcClock
    this.wsUrl = resolveCollabWsUrl(options.wsUrl)
    this.wsFactory =
      options.webSocketFactory ?? ((url: string) => new WebSocket(url) as unknown as WebSocketLike)
    this.reconnectDelayMs = options.reconnectDelayMs ?? 2500

    this.lww.hydrateFromTransactions(this.store.getSnapshot().transactions)

    this.unsubscribeStore = this.store.subscribe((snapshot, event) => {
      if (event.type === 'reset') {
        this.lww.hydrateFromTransactions(snapshot.transactions)
        return
      }
      if (event.type === 'transient_changed') {
        for (const tx of snapshot.transactions) {
          if (!this.lww.hasSeenTransaction(tx.id)) {
            this.lww.recordTransaction(tx)
          }
        }
        return
      }
      if (event.type === 'transaction_applied' && event.transaction !== undefined) {
        this.lww.recordTransaction(event.transaction)
        if (!this.applyingRemote) {
          this.broadcastTransaction(event.transaction)
        }
      }
    })

    if (this.mode === 'collab') {
      this.connect()
    }
  }

  getStatus(): CollabStatus {
    return {
      mode: this.mode,
      state: this.state,
      roomId: this.roomId,
      self: this.selfPeer,
      peers: this.peers,
      ...(this.lastError === undefined ? {} : { lastError: this.lastError }),
    }
  }

  subscribe(listener: CollabStatusListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /** 切换单机 / 协同模式 (D18 降级开关) */
  setMode(nextMode: CollabMode): void {
    if (this.disposed || this.mode === nextMode) return
    this.mode = nextMode
    this.clearReconnectTimer()

    if (nextMode === 'standalone') {
      this.closeSocket()
      this.peers = []
      this.lastError = undefined
      this.state = 'standalone'
      this.emitStatus()
      return
    }

    this.lastError = undefined
    this.connect()
  }

  /** 切换画布会话时同步切换协同房间 */
  setRoom(nextRoomId: string): void {
    if (this.disposed || !nextRoomId || this.roomId === nextRoomId) return
    this.roomId = nextRoomId
    this.peers = this.mode === 'collab' ? [this.selfPeer] : []
    this.lww.hydrateFromTransactions(this.store.getSnapshot().transactions)

    if (this.mode === 'collab') {
      if (this.socket !== null && this.socket.readyState === 1) {
        this.sendRaw({ type: 'join', roomId: this.roomId, peer: this.selfPeer })
        this.emitStatus()
      } else {
        this.connect()
      }
    } else {
      this.emitStatus()
    }
  }

  /** 手动触发重连 */
  reconnect(): void {
    if (this.disposed || this.mode !== 'collab') return
    this.clearReconnectTimer()
    this.connect()
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.clearReconnectTimer()
    this.unsubscribeStore()
    this.closeSocket()
    this.listeners.clear()
  }

  private emitStatus(): void {
    const snapshot = this.getStatus()
    for (const listener of this.listeners) {
      listener(snapshot)
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
  }

  private closeSocket(): void {
    const active = this.socket
    this.socket = null
    if (active !== null) {
      active.onopen = null
      active.onmessage = null
      active.onclose = null
      active.onerror = null
      try {
        active.close()
      } catch {
        // 忽略关闭异常
      }
    }
  }

  private scheduleReconnect(): void {
    if (this.disposed || this.mode !== 'collab' || this.reconnectTimer !== null) return
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      if (!this.disposed && this.mode === 'collab') {
        this.connect()
      }
    }, this.reconnectDelayMs)
  }

  private connect(): void {
    this.closeSocket()
    this.state = 'connecting'
    this.emitStatus()

    let ws: WebSocketLike
    try {
      ws = this.wsFactory(this.wsUrl)
    } catch {
      this.state = 'degraded'
      this.peers = [this.selfPeer]
      this.lastError = '协同服务不可用，已自动降级单机运行'
      this.emitStatus()
      this.scheduleReconnect()
      return
    }

    this.socket = ws

    ws.onopen = () => {
      if (this.disposed || this.socket !== ws) return
      this.state = 'connected'
      this.lastError = undefined
      this.peers = [this.selfPeer]
      this.sendRaw({
        type: 'join',
        roomId: this.roomId,
        peer: this.selfPeer,
      })
      this.emitStatus()
    }

    ws.onmessage = (event) => {
      if (this.disposed || this.socket !== ws || typeof event.data !== 'string') return
      this.handleServerMessage(event.data)
    }

    ws.onerror = () => {
      if (this.disposed || this.socket !== ws) return
      this.lastError = '协同连接中断，已自动降级为本地单机运行'
    }

    ws.onclose = () => {
      if (this.disposed || this.socket !== ws) return
      this.socket = null
      if (this.mode === 'collab') {
        this.state = 'degraded'
        this.peers = [this.selfPeer]
        this.lastError = this.lastError ?? '协同连接未就绪，当前以单机模式运行'
        this.emitStatus()
        this.scheduleReconnect()
      }
    }
  }

  private sendRaw(payload: Record<string, unknown>): void {
    if (this.socket === null || this.socket.readyState !== 1) return
    try {
      this.socket.send(JSON.stringify(payload))
    } catch {
      // 发送失败交给 onclose 统一进入 degraded 重连
    }
  }

  private broadcastTransaction(tx: AttributedTransaction): void {
    if (this.mode !== 'collab' || this.state !== 'connected') return
    this.sendRaw({
      type: 'tx',
      roomId: this.roomId,
      transaction: tx,
    })
  }

  private handleServerMessage(raw: string): void {
    let message: Record<string, unknown>
    try {
      message = JSON.parse(raw) as Record<string, unknown>
    } catch {
      return
    }

    if (message.roomId !== undefined && message.roomId !== this.roomId) {
      return
    }

    switch (message.type) {
      case 'presence': {
        if (!Array.isArray(message.peers)) return
        const validPeers: CollabPeer[] = []
        for (const item of message.peers) {
          if (
            item &&
            typeof item === 'object' &&
            typeof (item as CollabPeer).actorId === 'string' &&
            typeof (item as CollabPeer).name === 'string' &&
            typeof (item as CollabPeer).color === 'string'
          ) {
            validPeers.push(item as CollabPeer)
          }
        }
        this.peers = validPeers.length > 0 ? validPeers : [this.selfPeer]
        this.emitStatus()
        return
      }

      case 'tx': {
        const tx = message.transaction as AttributedTransaction | undefined
        if (!tx) return
        this.applyingRemote = true
        try {
          this.lww.applyRemoteTransaction(this.store, tx, this.clock)
        } finally {
          this.applyingRemote = false
        }
        return
      }

      case 'sync-request': {
        const requesterActorId =
          typeof message.requesterActorId === 'string' ? message.requesterActorId : ''
        if (!requesterActorId) return
        const snap = this.store.getSnapshot()
        // 仅当本端拥有元素或事务历史时响应同步请求
        if (Object.keys(snap.document.elements).length === 0 && snap.transactions.length === 0) {
          return
        }
        this.sendRaw({
          type: 'sync-snapshot',
          roomId: this.roomId,
          targetActorId: requesterActorId,
          document: snap.document,
          transactions: snap.transactions,
        })
        return
      }

      case 'sync-snapshot': {
        const incomingTxs = Array.isArray(message.transactions)
          ? (message.transactions as AttributedTransaction[])
          : []
        const incomingDoc = message.document as CanvasDocument | undefined

        const remoteKnownIds = new Set<string>()
        for (const tx of incomingTxs) {
          if (tx && typeof tx.id === 'string') {
            remoteKnownIds.add(tx.id)
          }
        }

        this.applyingRemote = true
        try {
          const localSnap = this.store.getSnapshot()
          const isLocalEmpty =
            Object.keys(localSnap.document.elements).length === 0 &&
            localSnap.transactions.length === 0

          for (const tx of incomingTxs) {
            this.lww.applyRemoteTransaction(this.store, tx, this.clock)
          }

          if (
            isLocalEmpty &&
            incomingDoc &&
            JSON.stringify(this.store.getDocument().elements) !==
              JSON.stringify(incomingDoc.elements)
          ) {
            try {
              this.store.reset(incomingDoc, { keepTransactions: true })
              this.lww.hydrateFromTransactions(this.store.getSnapshot().transactions)
            } catch {
              // 损坏的远端快照不破坏本地空画布
            }
          }
        } finally {
          this.applyingRemote = false
        }

        // 将离线或单机阶段产生的本端独有增量事务补推至同房间成员，达成双向同步收敛
        if (this.mode === 'collab' && this.state === 'connected') {
          const localTransactions = this.store.getSnapshot().transactions
          for (const tx of localTransactions) {
            if (!remoteKnownIds.has(tx.id)) {
              this.broadcastTransaction(tx)
            }
          }
        }
        return
      }

      default:
        return
    }
  }
}
