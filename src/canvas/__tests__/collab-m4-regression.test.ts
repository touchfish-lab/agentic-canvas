import { randomBytes } from 'node:crypto'
import { createServer, request as httpRequest, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Duplex } from 'node:stream'
import { afterEach, describe, expect, it } from 'vitest'
import { type CanvasElement, createEmptyCanvasDocument } from '../../shared/element'
import { type AttributedTransaction, createHlc } from '../../shared/transaction'
import {
  WS_OPCODE,
  WsFrameDecoder,
  computeWsAcceptKey,
  encodeWsFrame,
  encodeWsText,
} from '../../server/ws-codec'
import { createCollabRelayServer, type CollabRelayServer } from '../../server/collab-relay'
import {
  CanvasCollabClient,
  LocalHlcClock,
  type WebSocketFactory,
  type WebSocketLike,
  createCanvasStore,
  deriveAuditTrail,
  deriveElementAttributions,
  hydrateStoreTransactions,
  resolveActiveTransactions,
} from '../index'

/** 基于 Node 原生 HTTP Upgrade 与 RFC 6455 帧编解码的真实 TCP WebSocket 客户端 */
class NodeTcpWebSocket implements WebSocketLike {
  readyState = 0
  onopen: ((event: unknown) => void) | null = null
  onmessage: ((event: { readonly data: unknown }) => void) | null = null
  onclose: ((event: unknown) => void) | null = null
  onerror: ((event: unknown) => void) | null = null

  private socket: Duplex | null = null
  private req: ReturnType<typeof httpRequest> | null = null
  private closedManually = false
  private readonly decoder = new WsFrameDecoder()

  constructor(urlString: string) {
    const parsed = new URL(urlString)
    const secKey = randomBytes(16).toString('base64')
    const port = parsed.port !== '' ? Number(parsed.port) : parsed.protocol === 'wss:' ? 443 : 80
    const path = `${parsed.pathname}${parsed.search}`

    const req = httpRequest({
      host: parsed.hostname,
      port,
      path,
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': secKey,
      },
    })
    this.req = req

    req.on('error', () => {
      if (this.closedManually || this.readyState === 3) return
      this.readyState = 3
      this.onerror?.({})
      this.onclose?.({})
    })

    req.on('upgrade', (res: IncomingMessage, socket: Duplex, head: Buffer) => {
      if (this.closedManually) {
        socket.destroy()
        return
      }
      if (res.headers['sec-websocket-accept'] !== computeWsAcceptKey(secKey)) {
        socket.destroy()
        this.readyState = 3
        this.onerror?.({})
        this.onclose?.({})
        return
      }

      this.socket = socket
      this.readyState = 1

      const handleChunk = (chunk: Buffer): void => {
        if (chunk.length === 0) return
        for (const frame of this.decoder.push(chunk)) {
          if (frame.opcode === WS_OPCODE.TEXT) {
            this.onmessage?.({ data: frame.payload.toString('utf8') })
          } else if (frame.opcode === WS_OPCODE.PING) {
            if (!socket.destroyed && socket.writable) {
              socket.write(encodeWsFrame(WS_OPCODE.PONG, frame.payload, true))
            }
          } else if (frame.opcode === WS_OPCODE.CLOSE) {
            this.close()
          }
        }
      }

      socket.on('data', handleChunk)
      socket.on('error', () => {
        if (this.closedManually || this.readyState === 3) return
        this.readyState = 3
        this.onerror?.({})
        this.onclose?.({})
      })
      socket.on('close', () => {
        if (this.readyState === 3) return
        this.readyState = 3
        this.onclose?.({})
      })

      this.onopen?.({})
      if (head.length > 0) {
        handleChunk(head)
      }
    })

    req.end()
  }

  send(data: string): void {
    if (this.readyState !== 1 || this.socket === null || this.socket.destroyed) return
    this.socket.write(encodeWsText(data, true))
  }

  close(): void {
    if (this.readyState === 3) return
    this.closedManually = true
    this.readyState = 3
    if (this.socket !== null && !this.socket.destroyed) {
      try {
        this.socket.write(encodeWsFrame(WS_OPCODE.CLOSE, Buffer.alloc(0), true))
      } catch {
        // 忽略关闭帧写入错误
      }
      this.socket.destroy()
    } else if (this.req !== null) {
      this.req.destroy()
    }
    this.onclose?.({})
  }
}

function createNodeWsFactory(): WebSocketFactory {
  return (url: string) => new NodeTcpWebSocket(url)
}

async function waitUntil(
  predicate: () => boolean,
  label: string,
  timeoutMs: number = 4000,
): Promise<void> {
  const started = Date.now()
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) {
      throw new Error(`等待条件超时: ${label}`)
    }
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

function makeShape(id: string, text: string, x: number = 100): CanvasElement {
  return {
    id,
    type: 'shape',
    shapeKind: 'rectangle',
    position: { x, y: 120 },
    size: { width: 160, height: 80 },
    style: {},
    text,
  }
}

function makeConnector(id: string, fromId: string, toId: string, text?: string): CanvasElement {
  return {
    id,
    type: 'connector',
    fromId,
    toId,
    position: { x: 180, y: 160 },
    size: { width: 100, height: 2 },
    style: {},
    ...(text === undefined ? {} : { text }),
  }
}

describe('M4 真实 WebSocket 协同收敛、混合撤销与降级重连回归测试', () => {
  const servers: Array<{ server: Server; relay: CollabRelayServer }> = []
  const clients: CanvasCollabClient[] = []

  afterEach(async () => {
    while (clients.length > 0) {
      clients.pop()?.dispose()
    }
    while (servers.length > 0) {
      const item = servers.pop()!
      item.relay.closeAll()
      await new Promise<void>((done) => item.server.close(() => done()))
    }
  })

  async function startRelay(): Promise<{ wsUrl: string; relay: CollabRelayServer }> {
    const relay = createCollabRelayServer()
    const server = createServer((_req, res) => {
      res.statusCode = 404
      res.end()
    })
    server.on('upgrade', (request, socket, head) => {
      if (!relay.handleUpgrade(request, socket, head)) {
        socket.destroy()
      }
    })
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', () => done()))
    const address = server.address() as AddressInfo
    servers.push({ server, relay })
    return {
      wsUrl: `ws://127.0.0.1:${address.port}/ws/collab`,
      relay,
    }
  }

  it('真实 WebSocket 双端并发删节点与建改连线经 LWW 级联过滤后终态一致', async () => {
    const { wsUrl } = await startRelay()
    const storeA = createCanvasStore()
    const storeB = createCanvasStore()
    const wsFactory = createNodeWsFactory()

    const clientA = new CanvasCollabClient({
      store: storeA,
      roomId: 'room-cascade',
      mode: 'collab',
      peer: { actorId: 'peer-a', name: '成员A', color: '#38bdf8' },
      clock: new LocalHlcClock(),
      wsUrl,
      webSocketFactory: wsFactory,
    })
    const clientB = new CanvasCollabClient({
      store: storeB,
      roomId: 'room-cascade',
      mode: 'collab',
      peer: { actorId: 'peer-b', name: '成员B', color: '#a78bfa' },
      clock: new LocalHlcClock(),
      wsUrl,
      webSocketFactory: wsFactory,
    })
    clients.push(clientA, clientB)

    await waitUntil(
      () => clientA.getStatus().peers.length === 2 && clientB.getStatus().peers.length === 2,
      '双端加入同一房间',
    )

    // 端 A 初始化三个节点及一条既有连线 conn-1 (n1 -> n3)
    storeA.applyTransaction({
      id: 'tx-seed',
      origin: 'user',
      actorId: 'peer-a',
      episode: 'ep-seed',
      hlc: createHlc(1_000, 0),
      operations: [
        { kind: 'create', element: makeShape('n1', '节点1', 80) },
        { kind: 'create', element: makeShape('n2', '节点2', 280) },
        { kind: 'create', element: makeShape('n3', '节点3', 480) },
        { kind: 'create', element: makeConnector('conn-1', 'n1', 'n3', '初始连线') },
      ],
    })

    await waitUntil(
      () => Object.keys(storeB.getDocument().elements).length === 4,
      '端 B 同步初始画布',
    )

    // 端 B 暂切单机以稳定构造并发事务：端 A 删除 n2，同时端 B 批量改 n1、建 conn-new 连 n2、改 conn-1 连向 n2
    clientB.setMode('standalone')
    await waitUntil(() => clientA.getStatus().peers.length === 1, '端 B 离线脱离房间')

    storeA.applyTransaction({
      id: 'tx-a-delete-n2',
      origin: 'user',
      actorId: 'peer-a',
      episode: 'ep-a-del',
      hlc: createHlc(2_000, 0),
      operations: [{ kind: 'delete', elementId: 'n2' }],
    })

    storeB.applyTransaction({
      id: 'tx-b-concurrent-ops',
      origin: 'user',
      actorId: 'peer-b',
      episode: 'ep-b-ops',
      hlc: createHlc(2_500, 0),
      operations: [
        { kind: 'update', elementId: 'n1', patch: { text: '节点1并发更新' } },
        { kind: 'create', element: makeConnector('conn-new', 'n1', 'n2', '新连线') },
        { kind: 'update', elementId: 'conn-1', patch: { toId: 'n2', text: '重连到节点2' } },
      ],
    })

    // 端 B 重新接入房间触发双向收敛：悬挂建/改连线应被安全清理，n1 合法更新保留且双端完全一致
    clientB.setMode('collab')

    await waitUntil(() => {
      const a = storeA.getDocument().elements
      const b = storeB.getDocument().elements
      return (
        a.n2 === undefined &&
        b.n2 === undefined &&
        a['conn-1'] === undefined &&
        b['conn-1'] === undefined &&
        a['conn-new'] === undefined &&
        b['conn-new'] === undefined &&
        (a.n1 as { text?: string } | undefined)?.text === '节点1并发更新' &&
        (b.n1 as { text?: string } | undefined)?.text === '节点1并发更新'
      )
    }, '并发删节点与连线双端收敛一致')

    expect(Object.keys(storeA.getDocument().elements).sort()).toEqual(['n1', 'n3'])
    expect(storeA.getDocument().elements).toEqual(storeB.getDocument().elements)
  })

  it('混合人机编辑后由发起端提交 reverts 整轮撤销事务，双端文档、归因与审计状态一致', async () => {
    const { wsUrl } = await startRelay()
    const storeA = createCanvasStore()
    const storeB = createCanvasStore()
    const wsFactory = createNodeWsFactory()

    const clientA = new CanvasCollabClient({
      store: storeA,
      roomId: 'room-undo',
      mode: 'collab',
      peer: { actorId: 'peer-a', name: '成员A', color: '#38bdf8' },
      clock: new LocalHlcClock(),
      wsUrl,
      webSocketFactory: wsFactory,
    })
    const clientB = new CanvasCollabClient({
      store: storeB,
      roomId: 'room-undo',
      mode: 'collab',
      peer: { actorId: 'peer-b', name: '成员B', color: '#a78bfa' },
      clock: new LocalHlcClock(),
      wsUrl,
      webSocketFactory: wsFactory,
    })
    clients.push(clientA, clientB)

    await waitUntil(
      () => clientA.getStatus().peers.length === 2 && clientB.getStatus().peers.length === 2,
      '双端入房就绪',
    )

    // 1. 端 A 本地用户先建节点 u1
    storeA.applyTransaction({
      id: 'tx-user-create',
      origin: 'user',
      actorId: 'peer-a',
      episode: 'ep-user-1',
      hlc: createHlc(1_100, 0),
      operations: [{ kind: 'create', element: makeShape('u1', '用户起点', 80) }],
    })

    // 2. 端 A 经 Agent 工具批量创建 ai1、ai2 与连线 ai-c
    const agentTx: AttributedTransaction = {
      id: 'tx-agent-create',
      origin: 'agent',
      actorId: 'agent-main',
      episode: 'ep-agent-1',
      hlc: createHlc(1_200, 0),
      operations: [
        { kind: 'create', element: makeShape('ai1', 'AI 节点1', 280) },
        { kind: 'create', element: makeShape('ai2', 'AI 节点2', 480) },
        { kind: 'create', element: makeConnector('ai-c', 'ai1', 'ai2', 'AI 连线') },
      ],
    }
    storeA.applyTransaction(agentTx)

    await waitUntil(
      () => Object.keys(storeB.getDocument().elements).length === 4,
      '端 B 同步人机初始元素',
    )

    // 3. 端 B 协作者修改已有用户节点 u1
    storeB.applyTransaction({
      id: 'tx-peerb-edit-u1',
      origin: 'user',
      actorId: 'peer-b',
      episode: 'ep-peerb-1',
      hlc: createHlc(1_300, 0),
      operations: [{ kind: 'update', elementId: 'u1', patch: { text: '协同修改后' } }],
    })

    await waitUntil(
      () =>
        (storeA.getDocument().elements.u1 as { text?: string } | undefined)?.text === '协同修改后',
      '端 A 同步端 B 修改',
    )

    // 4. 端 A 按 ep-agent-1 生成携带 reverts 的整轮逆向撤销事务
    storeA.applyTransaction({
      id: 'tx-revert-agent-1',
      origin: 'user',
      actorId: 'peer-a',
      episode: 'ep-revert-1',
      hlc: createHlc(1_400, 0),
      reverts: [agentTx.id],
      operations: [
        { kind: 'delete', elementId: 'ai-c' },
        { kind: 'delete', elementId: 'ai1' },
        { kind: 'delete', elementId: 'ai2' },
      ],
    })

    await waitUntil(
      () =>
        storeB.getDocument().elements.ai1 === undefined &&
        storeB.getDocument().elements.ai2 === undefined &&
        storeB.getDocument().elements['ai-c'] === undefined,
      '端 B 应用撤销事务移除 AI 元素',
    )

    expect(storeA.getDocument().elements).toEqual(storeB.getDocument().elements)
    expect(Object.keys(storeA.getDocument().elements)).toEqual(['u1'])
    expect((storeB.getDocument().elements.u1 as { text: string }).text).toBe('协同修改后')

    const snapA = storeA.getSnapshot()
    const snapB = storeB.getSnapshot()
    expect(resolveActiveTransactions(snapA.transactions).map((tx) => tx.id)).toEqual([
      'tx-user-create',
      'tx-peerb-edit-u1',
    ])
    expect(resolveActiveTransactions(snapB.transactions).map((tx) => tx.id)).toEqual([
      'tx-user-create',
      'tx-peerb-edit-u1',
    ])

    const attrA = deriveElementAttributions(snapA.transactions, snapA.document.elements, 'peer-a')
    const attrB = deriveElementAttributions(snapB.transactions, snapB.document.elements, 'peer-b')
    expect(attrA.byElementId.u1?.kind).toBe('remote')
    expect(attrB.byElementId.u1?.kind).toBe('user')

    const auditA = deriveAuditTrail({
      transactions: snapA.transactions,
      currentElements: snapA.document.elements,
      localActorIds: 'peer-a',
    })
    const auditB = deriveAuditTrail({
      transactions: snapB.transactions,
      currentElements: snapB.document.elements,
      localActorIds: 'peer-b',
    })
    expect(auditA.revertedEpisodes.has('ep-agent-1')).toBe(true)
    expect(auditB.revertedEpisodes.has('ep-agent-1')).toBe(true)
    expect(auditA.counts.remote).toBe(1)
    expect(auditB.counts.user).toBe(1)
  })

  it('单机降级切换与重连入房后双向补齐增量事务并收敛至相同终态', async () => {
    const { wsUrl } = await startRelay()
    const storeA = createCanvasStore()
    const storeB = createCanvasStore()
    const wsFactory = createNodeWsFactory()

    const clientA = new CanvasCollabClient({
      store: storeA,
      roomId: 'room-reconnect',
      mode: 'collab',
      peer: { actorId: 'peer-a', name: '成员A', color: '#38bdf8' },
      clock: new LocalHlcClock(),
      wsUrl,
      webSocketFactory: wsFactory,
    })
    const clientB = new CanvasCollabClient({
      store: storeB,
      roomId: 'room-reconnect',
      mode: 'collab',
      peer: { actorId: 'peer-b', name: '成员B', color: '#a78bfa' },
      clock: new LocalHlcClock(),
      wsUrl,
      webSocketFactory: wsFactory,
    })
    clients.push(clientA, clientB)

    await waitUntil(
      () => clientA.getStatus().peers.length === 2 && clientB.getStatus().peers.length === 2,
      '双端初次连接同一房间',
    )

    storeA.applyTransaction({
      id: 'tx-base',
      origin: 'user',
      actorId: 'peer-a',
      episode: 'ep-base',
      hlc: createHlc(1_000, 0),
      operations: [{ kind: 'create', element: makeShape('shared-box', '共享初稿', 100) }],
    })
    await waitUntil(
      () => storeB.getDocument().elements['shared-box'] !== undefined,
      '端 B 同步初始卡片',
    )

    // 端 B 切换至单机模式，期间双方各自修改互不相交或带顺序的事务
    clientB.setMode('standalone')
    expect(clientB.getStatus().state).toBe('standalone')
    await waitUntil(() => clientA.getStatus().peers.length === 1, '端 B 切换单机离开房间')

    storeA.applyTransaction({
      id: 'tx-a-online-only',
      origin: 'user',
      actorId: 'peer-a',
      episode: 'ep-a-online',
      hlc: createHlc(2_000, 0),
      operations: [{ kind: 'create', element: makeShape('online-a-card', 'A 在线新增', 320) }],
    })

    storeB.applyTransaction({
      id: 'tx-b-offline-create',
      origin: 'user',
      actorId: 'peer-b',
      episode: 'ep-b-offline',
      hlc: createHlc(2_100, 0),
      operations: [
        { kind: 'create', element: makeShape('offline-b-card', 'B 离线新增', 540) },
        { kind: 'update', elementId: 'shared-box', patch: { text: 'B 离线修订' } },
      ],
    })

    // 切回协同模式重连同一房间，验证双向增量补齐与连接恢复
    clientB.setMode('collab')

    await waitUntil(() => {
      const a = storeA.getDocument().elements
      const b = storeB.getDocument().elements
      return (
        clientB.getStatus().state === 'connected' &&
        clientB.getStatus().peers.length === 2 &&
        a['online-a-card'] !== undefined &&
        b['online-a-card'] !== undefined &&
        a['offline-b-card'] !== undefined &&
        b['offline-b-card'] !== undefined &&
        (a['shared-box'] as { text?: string } | undefined)?.text === 'B 离线修订' &&
        (b['shared-box'] as { text?: string } | undefined)?.text === 'B 离线修订'
      )
    }, '重连入房后双向增量收敛一致')

    expect(storeA.getDocument().elements).toEqual(storeB.getDocument().elements)
  })

  it('hydrateStoreTransactions 触发 transient_changed 后补录水位线并抵御陈旧远端事务覆盖', async () => {
    const { wsUrl } = await startRelay()
    const wsFactory = createNodeWsFactory()

    const baseDoc = createEmptyCanvasDocument({ id: 'canvas-hydrated', title: '水合测试画布' })
    const storeA = createCanvasStore({
      ...baseDoc,
      createdAt: 1_000,
      updatedAt: 1_500,
      elements: {
        'hydrated-box': makeShape('hydrated-box', '旧基线文本', 120),
      },
    })
    const storeB = createCanvasStore({
      ...baseDoc,
      createdAt: 1_000,
      updatedAt: 2_000,
      elements: {
        'hydrated-box': makeShape('hydrated-box', '会话水合最新文本', 120),
      },
    })

    const clientA = new CanvasCollabClient({
      store: storeA,
      roomId: 'room-hydrate',
      mode: 'collab',
      peer: { actorId: 'peer-a', name: '成员A', color: '#38bdf8' },
      clock: new LocalHlcClock(),
      wsUrl,
      webSocketFactory: wsFactory,
    })
    const clientB = new CanvasCollabClient({
      store: storeB,
      roomId: 'room-hydrate',
      mode: 'collab',
      peer: { actorId: 'peer-b', name: '成员B', color: '#a78bfa' },
      clock: new LocalHlcClock(),
      wsUrl,
      webSocketFactory: wsFactory,
    })
    clients.push(clientA, clientB)

    await waitUntil(
      () => clientA.getStatus().peers.length === 2 && clientB.getStatus().peers.length === 2,
      '水合场景双端入房',
    )

    // 客户端建立后通过水合接口写入较新水位线(HLC 3_000)的历史事务，触发 transient_changed 事件
    hydrateStoreTransactions(storeB, [
      {
        id: 'tx-hydrated-3000',
        origin: 'user',
        actorId: 'peer-b',
        episode: 'ep-hydrated',
        hlc: createHlc(3_000, 0),
        operations: [
          { kind: 'update', elementId: 'hydrated-box', patch: { text: '会话水合最新文本' } },
        ],
      },
    ])

    // 端 A 对同一元素发出陈旧修改(HLC 2_500)，随后在同一连接发出新元素探针事务保证 FIFO 收包顺序
    storeA.applyTransaction({
      id: 'tx-a-stale-2500',
      origin: 'user',
      actorId: 'peer-a',
      episode: 'ep-stale',
      hlc: createHlc(2_500, 0),
      operations: [{ kind: 'update', elementId: 'hydrated-box', patch: { text: '陈旧覆盖文本' } }],
    })
    storeA.applyTransaction({
      id: 'tx-a-probe',
      origin: 'user',
      actorId: 'peer-a',
      episode: 'ep-probe',
      hlc: createHlc(3_100, 0),
      operations: [{ kind: 'create', element: makeShape('probe-box', '探针元素', 360) }],
    })

    await waitUntil(
      () => storeB.getDocument().elements['probe-box'] !== undefined,
      '端 B 接收完整有序消息批次',
    )
    expect((storeB.getDocument().elements['hydrated-box'] as { text: string }).text).toBe(
      '会话水合最新文本',
    )
  })
})
