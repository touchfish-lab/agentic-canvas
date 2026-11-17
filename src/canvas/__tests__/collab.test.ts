import { describe, expect, it } from 'vitest'
import { type AttributedTransaction, compareHlc, createHlc } from '../../shared/transaction'
import {
  CanvasCollabClient,
  ElementLwwTracker,
  LocalHlcClock,
  type WebSocketLike,
  createCanvasStore,
  resolveCollabWsUrl,
} from '../index'

/** 内存模拟中继总线, 用于在单元测试中确定性连接多个 CanvasCollabClient */
class InMemoryWsHub {
  private readonly rooms = new Map<string, Set<MockSocket>>()

  connect = (): WebSocketLike => {
    const socket = new MockSocket(this)
    queueMicrotask(() => socket.open())
    return socket
  }

  handleClientPayload(sender: MockSocket, raw: string): void {
    const msg = JSON.parse(raw) as Record<string, unknown>
    if (msg.type === 'join') {
      const roomId = String(msg.roomId)
      const peer = msg.peer as { actorId: string; name: string; color: string }
      sender.roomId = roomId
      sender.peer = peer

      let members = this.rooms.get(roomId)
      const host = members ? Array.from(members).find((item) => item !== sender) : undefined
      if (!members) {
        members = new Set()
        this.rooms.set(roomId, members)
      }
      members.add(socketOf(sender))

      sender.deliver({ type: 'joined', roomId, actorId: peer.actorId })
      const peers = Array.from(members)
        .map((m) => m.peer)
        .filter(Boolean)
      for (const member of members) {
        member.deliver({ type: 'presence', roomId, peers })
      }
      if (host !== undefined) {
        host.deliver({ type: 'sync-request', roomId, requesterActorId: peer.actorId })
      }
      return
    }

    if (msg.type === 'tx' && sender.roomId !== null) {
      const members = this.rooms.get(sender.roomId)
      if (!members) return
      for (const member of members) {
        if (member !== sender) {
          member.deliver({
            type: 'tx',
            roomId: sender.roomId,
            senderActorId: sender.peer?.actorId,
            transaction: msg.transaction,
          })
        }
      }
      return
    }

    if (msg.type === 'sync-snapshot' && sender.roomId !== null) {
      const members = this.rooms.get(sender.roomId)
      if (!members) return
      for (const member of members) {
        if (member.peer?.actorId === msg.targetActorId) {
          member.deliver({
            type: 'sync-snapshot',
            roomId: sender.roomId,
            senderActorId: sender.peer?.actorId,
            document: msg.document,
            transactions: msg.transactions,
          })
        }
      }
    }
  }

  disconnect(socket: MockSocket): void {
    if (socket.roomId !== null) {
      const members = this.rooms.get(socket.roomId)
      if (members) {
        members.delete(socket)
        const peers = Array.from(members)
          .map((m) => m.peer)
          .filter(Boolean)
        for (const member of members) {
          member.deliver({ type: 'presence', roomId: socket.roomId, peers })
        }
      }
    }
  }
}

function socketOf(socket: MockSocket): MockSocket {
  return socket
}

class MockSocket implements WebSocketLike {
  readyState = 0
  onopen: ((event: unknown) => void) | null = null
  onmessage: ((event: { readonly data: unknown }) => void) | null = null
  onclose: ((event: unknown) => void) | null = null
  onerror: ((event: unknown) => void) | null = null
  roomId: string | null = null
  peer: { actorId: string; name: string; color: string } | null = null
  private readonly hub: InMemoryWsHub

  constructor(hub: InMemoryWsHub) {
    this.hub = hub
  }

  open(): void {
    if (this.readyState !== 0) return
    this.readyState = 1
    this.onopen?.({})
  }

  deliver(payload: Record<string, unknown>): void {
    if (this.readyState !== 1) return
    this.onmessage?.({ data: JSON.stringify(payload) })
  }

  send(data: string): void {
    if (this.readyState !== 1) return
    this.hub.handleClientPayload(this, data)
  }

  close(): void {
    if (this.readyState === 3) return
    this.readyState = 3
    this.hub.disconnect(this)
    this.onclose?.({})
  }
}

describe('ElementLwwTracker 元素级 LWW 收敛与时钟推进', () => {
  it('同元素并发修改按 (hlc, actorId) 全序收敛到相同终态, 并推进本地 HLC 时钟', () => {
    const initCreate: AttributedTransaction = {
      id: 'tx-init',
      origin: 'user',
      actorId: 'peer-a',
      episode: 'ep-init',
      hlc: createHlc(1_000, 0),
      operations: [
        {
          kind: 'create',
          element: {
            id: 'shape-1',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 100, y: 100 },
            size: { width: 160, height: 96 },
            style: {},
            text: '初始文本',
          },
        },
      ],
    }

    const txFromA: AttributedTransaction = {
      id: 'tx-edit-a',
      origin: 'user',
      actorId: 'peer-a',
      episode: 'ep-a',
      hlc: createHlc(5_000, 2),
      operations: [{ kind: 'update', elementId: 'shape-1', patch: { text: '来自 A 的并发修改' } }],
    }

    // 相同 HLC 时间戳下, actorId 字典序更大的 peer-b 胜出
    const txFromB: AttributedTransaction = {
      id: 'tx-edit-b',
      origin: 'user',
      actorId: 'peer-b',
      episode: 'ep-b',
      hlc: createHlc(5_000, 2),
      operations: [{ kind: 'update', elementId: 'shape-1', patch: { text: '来自 B 的并发修改' } }],
    }

    // 客户端 A: 先应用本地 txFromA, 后收到远端 txFromB
    const storeA = createCanvasStore()
    const clockA = new LocalHlcClock()
    clockA.next(1_000)
    const trackerA = new ElementLwwTracker()
    storeA.applyTransaction(initCreate)
    trackerA.recordTransaction(initCreate)
    storeA.applyTransaction(txFromA)
    trackerA.recordTransaction(txFromA)

    const outcomeOnA = trackerA.applyRemoteTransaction(storeA, txFromB, clockA)
    expect(outcomeOnA.applied).toBe(true)

    // 客户端 B: 先应用本地 txFromB, 后收到远端 txFromA (陈旧操作应被跳过)
    const storeB = createCanvasStore()
    const clockB = new LocalHlcClock()
    clockB.next(1_000)
    const trackerB = new ElementLwwTracker()
    storeB.applyTransaction(initCreate)
    trackerB.recordTransaction(initCreate)
    storeB.applyTransaction(txFromB)
    trackerB.recordTransaction(txFromB)

    const outcomeOnB = trackerB.applyRemoteTransaction(storeB, txFromA, clockB)
    expect(outcomeOnB.applied).toBe(false)
    expect(outcomeOnB.skippedElementIds).toContain('shape-1')

    // 两端终态完全一致
    expect(storeA.getDocument().elements).toEqual(storeB.getDocument().elements)
    expect((storeA.getDocument().elements['shape-1'] as { text: string }).text).toBe(
      '来自 B 的并发修改',
    )

    // 验证远端高水位 HLC 已推进本地逻辑时钟
    expect(compareHlc(clockB.next(2_000), createHlc(5_000, 2))).toBeGreaterThan(0)
  })

  it('并发删除端点后收到较旧的远端连线创建时安全过滤, 不破坏结构不变量', () => {
    const store = createCanvasStore()
    const clock = new LocalHlcClock()
    const tracker = new ElementLwwTracker()

    const txNodes: AttributedTransaction = {
      id: 'tx-nodes',
      origin: 'user',
      actorId: 'peer-a',
      episode: 'ep-1',
      hlc: createHlc(1_000, 1),
      operations: [
        {
          kind: 'create',
          element: {
            id: 'node-1',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 40, y: 40 },
            size: { width: 120, height: 80 },
            style: {},
            text: 'N1',
          },
        },
        {
          kind: 'create',
          element: {
            id: 'node-2',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 240, y: 40 },
            size: { width: 120, height: 80 },
            style: {},
            text: 'N2',
          },
        },
      ],
    }
    store.applyTransaction(txNodes)
    tracker.recordTransaction(txNodes)

    // 本地删除了 node-2
    const txDeleteNode2: AttributedTransaction = {
      id: 'tx-del-n2',
      origin: 'user',
      actorId: 'peer-a',
      episode: 'ep-2',
      hlc: createHlc(2_000, 0),
      operations: [{ kind: 'delete', elementId: 'node-2' }],
    }
    store.applyTransaction(txDeleteNode2)
    tracker.recordTransaction(txDeleteNode2)

    // 远端并发发来引用已删除 node-2 的连线创建事务
    const txRemoteConnector: AttributedTransaction = {
      id: 'tx-remote-conn',
      origin: 'user',
      actorId: 'peer-b',
      episode: 'ep-remote',
      hlc: createHlc(1_500, 0),
      operations: [
        {
          kind: 'create',
          element: {
            id: 'conn-dangling',
            type: 'connector',
            fromId: 'node-1',
            toId: 'node-2',
            position: { x: 160, y: 80 },
            size: { width: 80, height: 1 },
            style: {},
          },
        },
      ],
    }

    const outcome = tracker.applyRemoteTransaction(store, txRemoteConnector, clock)
    expect(outcome.applied).toBe(false)
    expect(store.getDocument().elements['conn-dangling']).toBeUndefined()
  })
})

describe('CanvasCollabClient 实时同步与单机降级兜底', () => {
  it('双客户端同房间实时同步事务, 且新加入客户端可自动拉取已有画布快照', async () => {
    const hub = new InMemoryWsHub()
    const storeA = createCanvasStore()
    const storeB = createCanvasStore()

    const clientA = new CanvasCollabClient({
      store: storeA,
      roomId: 'room-alpha',
      mode: 'collab',
      peer: { actorId: 'peer-a', name: 'A', color: '#38bdf8' },
      webSocketFactory: hub.connect,
    })

    await Promise.resolve()
    expect(clientA.getStatus().state).toBe('connected')

    // A 先创建节点
    storeA.applyTransaction({
      id: 'tx-a1',
      origin: 'user',
      actorId: 'peer-a',
      episode: 'ep-a1',
      hlc: createHlc(1_000, 0),
      operations: [
        {
          kind: 'create',
          element: {
            id: 'card-1',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 120, y: 80 },
            size: { width: 160, height: 96 },
            style: {},
            text: '协同节点',
          },
        },
      ],
    })

    // B 后加入同一房间, 应通过 sync-request / sync-snapshot 自动获得 card-1
    const clientB = new CanvasCollabClient({
      store: storeB,
      roomId: 'room-alpha',
      mode: 'collab',
      peer: { actorId: 'peer-b', name: 'B', color: '#a78bfa' },
      webSocketFactory: hub.connect,
    })

    await Promise.resolve()
    expect(clientB.getStatus().peers).toHaveLength(2)
    expect(storeB.getDocument().elements['card-1']).toBeDefined()

    // B 修改节点文本, A 立即同步收到
    storeB.applyTransaction({
      id: 'tx-b1',
      origin: 'user',
      actorId: 'peer-b',
      episode: 'ep-b1',
      hlc: createHlc(2_000, 0),
      operations: [{ kind: 'update', elementId: 'card-1', patch: { text: 'B 已更新' } }],
    })

    expect((storeA.getDocument().elements['card-1'] as { text: string }).text).toBe('B 已更新')

    clientA.dispose()
    clientB.dispose()
  })

  it('协同连接异常时自动进入 degraded 单机兜底, 本地编辑完全不受阻塞 (D18)', () => {
    const store = createCanvasStore()
    const client = new CanvasCollabClient({
      store,
      roomId: 'room-offline',
      mode: 'collab',
      peer: { actorId: 'peer-local', name: '本地用户', color: '#34d399' },
      reconnectDelayMs: 60_000,
      webSocketFactory: () => {
        throw new Error('模拟网络不可达')
      },
    })

    expect(client.getStatus().state).toBe('degraded')
    expect(client.getStatus().lastError).toContain('降级')

    // 在 degraded 状态下本地写入正常生效
    store.applyTransaction({
      id: 'tx-offline-1',
      origin: 'user',
      actorId: 'peer-local',
      episode: 'ep-offline',
      hlc: createHlc(3_000, 0),
      operations: [
        {
          kind: 'create',
          element: {
            id: 'offline-text',
            type: 'text',
            position: { x: 60, y: 60 },
            size: { width: 120, height: 36 },
            style: {},
            text: '离线照常编辑',
          },
        },
      ],
    })
    expect(store.getDocument().elements['offline-text']).toBeDefined()

    // 手动切回单机模式后清除告警状态
    client.setMode('standalone')
    expect(client.getStatus().state).toBe('standalone')
    expect(client.getStatus().lastError).toBeUndefined()

    client.dispose()
  })

  it('按显式 wsUrl、VITE_COLLAB_WS_URL、默认回退的优先级解析协同服务地址', () => {
    expect(resolveCollabWsUrl('  ws://192.168.1.10:8787/ws/collab  ', 'ws://ignored/ws')).toBe(
      'ws://192.168.1.10:8787/ws/collab',
    )
    expect(resolveCollabWsUrl(undefined, '  wss://relay.example.com/ws/collab  ')).toBe(
      'wss://relay.example.com/ws/collab',
    )
    expect(resolveCollabWsUrl(undefined, '   ')).toBe('ws://localhost:5173/ws/collab')

    let capturedUrl = ''
    const store = createCanvasStore()
    const client = new CanvasCollabClient({
      store,
      roomId: 'room-custom-url',
      mode: 'collab',
      wsUrl: 'ws://192.168.1.25:8787/ws/collab',
      webSocketFactory: (url) => {
        capturedUrl = url
        return new MockSocket(new InMemoryWsHub())
      },
    })
    expect(capturedUrl).toBe('ws://192.168.1.25:8787/ws/collab')
    client.dispose()
  })
})
