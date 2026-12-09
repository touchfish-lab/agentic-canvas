import { randomBytes } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { request as httpRequest, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Duplex } from 'node:stream'
import { afterEach, describe, expect, it } from 'vitest'
import {
  WS_OPCODE,
  WsFrameDecoder,
  computeWsAcceptKey,
  createAgenticServer,
  createCollabRelayServer,
  encodeWsFrame,
  encodeWsText,
} from '../index.js'

interface TestWsConnection {
  sendJson(payload: Record<string, unknown>): void
  nextMessage(timeoutMs?: number): Promise<Record<string, unknown>>
  close(): void
}

/** 使用 Node 原生 HTTP Upgrade 连接协同中继, 兼容 tsconfig.server.json 的纯 Node 类型环境 */
function openTestWsClient(port: number, path: string = '/ws/collab'): Promise<TestWsConnection> {
  return new Promise((resolve, reject) => {
    const secKey = randomBytes(16).toString('base64')
    const req = httpRequest({
      host: '127.0.0.1',
      port,
      path,
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': secKey,
      },
    })

    req.on('error', reject)

    req.on('upgrade', (res: IncomingMessage, socket: Duplex, head: Buffer) => {
      const expectedAccept = computeWsAcceptKey(secKey)
      if (res.headers['sec-websocket-accept'] !== expectedAccept) {
        socket.destroy()
        reject(new Error('Sec-WebSocket-Accept 校验失败'))
        return
      }

      const decoder = new WsFrameDecoder()
      const queue: Record<string, unknown>[] = []
      const waiters: Array<(msg: Record<string, unknown>) => void> = []

      const onData = (chunk: Buffer): void => {
        if (chunk.length === 0) return
        const frames = decoder.push(chunk)
        for (const frame of frames) {
          if (frame.opcode === WS_OPCODE.TEXT) {
            const parsed = JSON.parse(frame.payload.toString('utf8')) as Record<string, unknown>
            const waiter = waiters.shift()
            if (waiter !== undefined) {
              waiter(parsed)
            } else {
              queue.push(parsed)
            }
          }
        }
      }

      socket.on('data', onData)
      if (head.length > 0) {
        onData(head)
      }

      resolve({
        sendJson(payload: Record<string, unknown>): void {
          socket.write(encodeWsText(JSON.stringify(payload), true))
        },
        nextMessage(timeoutMs: number = 2000): Promise<Record<string, unknown>> {
          const buffered = queue.shift()
          if (buffered !== undefined) {
            return Promise.resolve(buffered)
          }
          return new Promise((resolveMsg, rejectMsg) => {
            const timer = setTimeout(() => {
              const idx = waiters.indexOf(onMsg)
              if (idx >= 0) waiters.splice(idx, 1)
              rejectMsg(new Error('等待 WebSocket 消息超时'))
            }, timeoutMs)
            const onMsg = (msg: Record<string, unknown>): void => {
              clearTimeout(timer)
              resolveMsg(msg)
            }
            waiters.push(onMsg)
          })
        },
        close(): void {
          if (!socket.destroyed) {
            socket.write(encodeWsFrame(WS_OPCODE.CLOSE, Buffer.alloc(0), true))
            socket.destroy()
          }
        },
      })
    })

    req.end()
  })
}

describe('ws-codec 编解码器', () => {
  it('支持短帧、16 位扩展长度帧、64 位扩展长度帧及客户端掩码解码', () => {
    const decoder = new WsFrameDecoder()
    const shortMsg = 'hello-collab'
    const mediumMsg = 'm'.repeat(1024)
    const largePayload = Buffer.alloc(70_000, 0x61)

    const combined = Buffer.concat([
      encodeWsText(shortMsg, true),
      encodeWsText(mediumMsg, false),
      encodeWsFrame(WS_OPCODE.TEXT, largePayload, true),
    ])

    // 模拟 TCP 半包切分输入
    const part1 = combined.subarray(0, 17)
    const part2 = combined.subarray(17, 600)
    const part3 = combined.subarray(600)

    const frames = [...decoder.push(part1), ...decoder.push(part2), ...decoder.push(part3)]
    expect(frames).toHaveLength(3)
    expect(frames[0]?.payload.toString('utf8')).toBe(shortMsg)
    expect(frames[1]?.payload.toString('utf8')).toBe(mediumMsg)
    expect(frames[2]?.payload.length).toBe(70_000)
  })

  it('支持多帧 continuation 分片重组并拒绝超限负载', () => {
    const decoder = new WsFrameDecoder(128)
    // 手工构造 3 个分片: 第一帧 FIN=0 opcode=TEXT, 中间帧 FIN=0 opcode=CONTINUATION, 尾帧 FIN=1 opcode=CONTINUATION
    const frag1 = Buffer.from([0x01, 0x05, ...Buffer.from('hello')])
    const frag2 = Buffer.from([0x00, 0x01, ...Buffer.from('-')])
    const frag3 = Buffer.from([0x80, 0x05, ...Buffer.from('world')])
    const decoded = decoder.push(Buffer.concat([frag1, frag2, frag3]))
    expect(decoded).toHaveLength(1)
    expect(decoded[0]?.opcode).toBe(WS_OPCODE.TEXT)
    expect(decoded[0]?.payload.toString('utf8')).toBe('hello-world')

    const oversized = encodeWsFrame(WS_OPCODE.TEXT, Buffer.alloc(256, 0x42), false)
    expect(() => decoder.push(oversized)).toThrow(/超过上限/)
  })

  it('处理空输入、半包 16/64 位头、控制帧、64 位超限、孤立续帧与分片超限', () => {
    const decoder = new WsFrameDecoder(64)
    expect(decoder.push(Buffer.alloc(0))).toEqual([])

    // 控制帧（PING / CLOSE）
    const pingFrame = encodeWsFrame(WS_OPCODE.PING, Buffer.from('hb'), true)
    const closeFrame = encodeWsFrame(WS_OPCODE.CLOSE)
    const ctrlDecoded = decoder.push(Buffer.concat([pingFrame, closeFrame]))
    expect(ctrlDecoded.map((f) => f.opcode)).toEqual([WS_OPCODE.PING, WS_OPCODE.CLOSE])
    expect(ctrlDecoded[0]?.payload.toString('utf8')).toBe('hb')

    // 16 位长度头半包（仅给 2 字节，再补齐后续）
    const medDecoder = new WsFrameDecoder(1024)
    const medFrame = encodeWsText('x'.repeat(200), false)
    expect(medDecoder.push(medFrame.subarray(0, 2))).toEqual([])
    const medOut = medDecoder.push(medFrame.subarray(2))
    expect(medOut).toHaveLength(1)
    expect(medOut[0]?.payload.length).toBe(200)

    // 64 位长度头半包 + 超限拦截
    const bigHeader = Buffer.alloc(10)
    bigHeader[0] = 0x81
    bigHeader[1] = 127
    bigHeader.writeBigUInt64BE(BigInt(999999), 2)
    expect(decoder.push(bigHeader.subarray(0, 4))).toEqual([])
    expect(() => decoder.push(bigHeader.subarray(4))).toThrow(/超过上限/)

    // 孤立 continuation 帧
    const orphanDecoder = new WsFrameDecoder(64)
    const orphanFrag = Buffer.from([0x80, 0x02, 0x61, 0x62])
    expect(() => orphanDecoder.push(orphanFrag)).toThrow(/孤立/)

    // 多片分片总长超过上限
    const fragLimitDecoder = new WsFrameDecoder(8)
    const f1 = Buffer.from([0x01, 0x05, ...Buffer.from('12345')])
    const f2 = Buffer.from([0x80, 0x05, ...Buffer.from('67890')])
    expect(fragLimitDecoder.push(f1)).toEqual([])
    expect(() => fragLimitDecoder.push(f2)).toThrow(/分片重组消息超过上限/)
  })
})

describe('collab-relay 与 createAgenticServer 集成测试', () => {
  const activeServers: Array<ReturnType<typeof createAgenticServer>> = []

  afterEach(async () => {
    while (activeServers.length > 0) {
      const instance = activeServers.pop()!
      instance.relay.closeAll()
      await new Promise<void>((resolve) => instance.server.close(() => resolve()))
    }
  })

  async function startTestServer(): Promise<{
    port: number
    instance: ReturnType<typeof createAgenticServer>
  }> {
    const instance = createAgenticServer({}, { ignoreStoredProviderConfig: true })
    activeServers.push(instance)
    await new Promise<void>((resolve) => instance.server.listen(0, '127.0.0.1', () => resolve()))
    const address = instance.server.address() as AddressInfo
    return { port: address.port, instance }
  }

  it('支持房间加入、在线成员列表广播、归因事务纯中继与新成员状态同步', async () => {
    const { port, instance } = await startTestServer()

    // 验证健康检查接口
    const healthRes = await fetch(`http://127.0.0.1:${port}/api/health`)
    expect(healthRes.status).toBe(200)
    const healthJson = (await healthRes.json()) as { ok: boolean; activeRooms: number }
    expect(healthJson.ok).toBe(true)
    expect(healthJson.activeRooms).toBe(0)

    const clientA = await openTestWsClient(port)
    clientA.sendJson({
      type: 'join',
      roomId: 'canvas-room-1',
      peer: { actorId: 'peer-a', name: '协作者 A', color: '#38bdf8' },
    })

    const joinedA = await clientA.nextMessage()
    expect(joinedA).toEqual({ type: 'joined', roomId: 'canvas-room-1', actorId: 'peer-a' })
    const presenceA1 = await clientA.nextMessage()
    expect(presenceA1.type).toBe('presence')
    expect(presenceA1.peers).toHaveLength(1)
    expect(instance.relay.getRoomCount()).toBe(1)

    // 第二个客户端加入同一房间
    const clientB = await openTestWsClient(port)
    clientB.sendJson({
      type: 'join',
      roomId: 'canvas-room-1',
      peer: { actorId: 'peer-b', name: '协作者 B', color: '#a78bfa' },
    })

    const joinedB = await clientB.nextMessage()
    expect(joinedB).toEqual({ type: 'joined', roomId: 'canvas-room-1', actorId: 'peer-b' })
    const presenceB = await clientB.nextMessage()
    expect(presenceB.type).toBe('presence')
    expect(presenceB.peers).toHaveLength(2)

    // clientA 收到更新后的双人 presence + 为新成员触发的 sync-request
    const msgA1 = await clientA.nextMessage()
    const msgA2 = await clientA.nextMessage()
    const typesA = [msgA1.type, msgA2.type]
    expect(typesA).toContain('presence')
    expect(typesA).toContain('sync-request')

    // clientA 回复 sync-snapshot 定向同步给 peer-b
    clientA.sendJson({
      type: 'sync-snapshot',
      roomId: 'canvas-room-1',
      targetActorId: 'peer-b',
      document: { id: 'doc-1', elements: {}, updatedAt: 1 },
      transactions: [{ id: 'tx-init' }],
    })
    const snapshotOnB = await clientB.nextMessage()
    expect(snapshotOnB.type).toBe('sync-snapshot')
    expect(snapshotOnB.senderActorId).toBe('peer-a')

    // clientB 发送归因事务 tx, 应原样中继给同房间 clientA 且不回传给自身
    const sampleTx = {
      id: 'tx-from-b',
      origin: 'user',
      actorId: 'peer-b',
      episode: 'ep-1',
      hlc: '0000019500000-0001-peer-b',
      operations: [],
    }
    clientB.sendJson({
      type: 'tx',
      roomId: 'canvas-room-1',
      transaction: sampleTx,
    })

    const relayedOnA = await clientA.nextMessage()
    expect(relayedOnA).toEqual({
      type: 'tx',
      roomId: 'canvas-room-1',
      senderActorId: 'peer-b',
      transaction: sampleTx,
    })

    // clientB 断开后, clientA 收到只剩 1 人的 presence 更新
    clientB.close()
    const afterLeavePresence = await clientA.nextMessage()
    expect(afterLeavePresence.type).toBe('presence')
    expect(afterLeavePresence.peers).toEqual([
      { actorId: 'peer-a', name: '协作者 A', color: '#38bdf8' },
    ])

    clientA.close()
  })

  it('非 /ws/collab 升级请求不会被协同中继拦截', () => {
    const { relay } = createAgenticServer({}, { ignoreStoredProviderConfig: true })
    let wrote = false
    const fakeSocket = {
      write() {
        wrote = true
        return true
      },
      destroy() {},
    } as unknown as Duplex
    const fakeReq = {
      url: '/vite-hmr',
      headers: { host: 'localhost:5173', 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==' },
    } as IncomingMessage

    expect(relay.handleUpgrade(fakeReq, fakeSocket, Buffer.alloc(0))).toBe(false)
    expect(wrote).toBe(false)
  })
})

/** 内存伪 Duplex 套接字，用于确定性覆盖协同中继的握手、控制帧与异常分支 */
class FakeRelaySocket extends EventEmitter {
  destroyed = false
  writable = true
  throwOnWrite = false
  readonly writes: Array<Buffer | string> = []

  write(chunk: Buffer | string): boolean {
    if (this.throwOnWrite) {
      throw new Error('simulated write error')
    }
    this.writes.push(chunk)
    return true
  }

  destroy(): void {
    this.destroyed = true
    this.writable = false
  }

  /** 解码服务端发出的全部 WebSocket 帧（跳过首条 HTTP 101 握手文本） */
  decodeServerFrames(): Array<{ opcode: number; payload: Buffer }> {
    const decoder = new WsFrameDecoder()
    const frames: Array<{ opcode: number; payload: Buffer }> = []
    for (const chunk of this.writes) {
      if (typeof chunk === 'string') continue
      frames.push(...decoder.push(chunk))
    }
    return frames
  }

  decodeServerJsonMessages(): Array<Record<string, unknown>> {
    return this.decodeServerFrames()
      .filter((f) => f.opcode === WS_OPCODE.TEXT)
      .map((f) => JSON.parse(f.payload.toString('utf8')) as Record<string, unknown>)
  }

  pushClientFrame(frame: Buffer): void {
    this.emit('data', frame)
  }

  pushClientJson(payload: unknown): void {
    this.pushClientFrame(encodeWsText(JSON.stringify(payload), true))
  }
}

function connectFakeClient(
  relay: ReturnType<typeof createCollabRelayServer>,
  opts?: { key?: string | string[]; url?: string; host?: string; head?: Buffer },
): { socket: FakeRelaySocket; accepted: boolean } {
  const socket = new FakeRelaySocket()
  const req = {
    url: opts?.url ?? '/ws/collab',
    headers: {
      host: opts?.host ?? '127.0.0.1:8787',
      ...(opts?.key === undefined
        ? { 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==' }
        : { 'sec-websocket-key': opts.key }),
    },
  } as unknown as IncomingMessage
  const accepted = relay.handleUpgrade(
    req,
    socket as unknown as Duplex,
    opts?.head ?? Buffer.alloc(0),
  )
  return { socket, accepted }
}

describe('collab-relay 协议边界与异常处理单测', () => {
  it('畸形 URL 放行、缺失 Sec-WebSocket-Key 返回 400 并销毁连接', () => {
    const relay = createCollabRelayServer()

    const badUrl = connectFakeClient(relay, { host: 'bad host name:::' })
    expect(badUrl.accepted).toBe(false)
    expect(badUrl.socket.writes).toHaveLength(0)

    const missingKey = connectFakeClient(relay, { key: '' })
    expect(missingKey.accepted).toBe(true)
    expect(String(missingKey.socket.writes[0])).toContain('400 Bad Request')
    expect(missingKey.socket.destroyed).toBe(true)

    // 数组形式 sec-websocket-key 与非空 head 预读帧（ping -> pong）
    const headPing = encodeWsText(JSON.stringify({ type: 'ping' }), true)
    const withHead = connectFakeClient(relay, {
      key: ['dGhlIHNhbXBsZSBub25jZQ=='],
      head: headPing,
    })
    expect(withHead.accepted).toBe(true)
    expect(withHead.socket.decodeServerJsonMessages()).toEqual([{ type: 'pong' }])
  })

  it('正确响应 WS PING/CLOSE 控制帧，并在畸形帧或写失败时安全断开清理', () => {
    const relay = createCollabRelayServer()

    // PING -> PONG，随后 CLOSE -> 回写 CLOSE 并清理
    const c1 = connectFakeClient(relay)
    c1.socket.pushClientFrame(encodeWsFrame(WS_OPCODE.PING, Buffer.from('abc'), true))
    c1.socket.pushClientFrame(encodeWsFrame(WS_OPCODE.CLOSE, Buffer.alloc(0), true))
    const frames1 = c1.socket.decodeServerFrames()
    expect(frames1.map((f) => f.opcode)).toEqual([WS_OPCODE.PONG, WS_OPCODE.CLOSE])
    expect(frames1[0]?.payload.toString('utf8')).toBe('abc')
    expect(c1.socket.destroyed).toBe(true)

    // 关闭后再次收到数据应忽略
    c1.socket.pushClientJson({ type: 'ping' })

    // 畸形孤立 continuation 帧触发 decoder 异常 -> 发送 CLOSE 并清理
    const c2 = connectFakeClient(relay)
    c2.socket.pushClientFrame(Buffer.from([0x80, 0x01, 0x41]))
    expect(c2.socket.decodeServerFrames().some((f) => f.opcode === WS_OPCODE.CLOSE)).toBe(true)
    expect(c2.socket.destroyed).toBe(true)

    // PING/CLOSE/decoder 异常期间 socket.write 抛错也能安全降级清理
    const c3 = connectFakeClient(relay)
    c3.socket.throwOnWrite = true
    c3.socket.pushClientFrame(encodeWsFrame(WS_OPCODE.PING, Buffer.from('x'), true))
    expect(c3.socket.destroyed).toBe(true)

    const c4 = connectFakeClient(relay)
    c4.socket.throwOnWrite = true
    c4.socket.pushClientFrame(encodeWsFrame(WS_OPCODE.CLOSE, Buffer.alloc(0), true))
    expect(c4.socket.destroyed).toBe(true)

    const c5 = connectFakeClient(relay)
    c5.socket.throwOnWrite = true
    c5.socket.pushClientFrame(Buffer.from([0x80, 0x01, 0x41]))
    expect(c5.socket.destroyed).toBe(true)
  })

  it('校验非法 JSON、缺失 type、非法 join、未加入状态消息及未知消息类型', () => {
    const relay = createCollabRelayServer()
    const { socket } = connectFakeClient(relay)

    // 非法 JSON
    socket.pushClientFrame(encodeWsText('{not-json', true))
    // 合法 JSON 但非对象 / 缺 type
    socket.pushClientJson(['array'])
    socket.pushClientJson({ foo: 1 })
    // 非法 join（空 roomId / 超长 roomId / 无效 peer / 空 actorId / 超长 actorId）
    socket.pushClientJson({ type: 'join', roomId: '  ', peer: { actorId: 'a' } })
    socket.pushClientJson({ type: 'join', roomId: 'r'.repeat(129), peer: { actorId: 'a' } })
    socket.pushClientJson({ type: 'join', roomId: 'room-x', peer: 'not-object' })
    socket.pushClientJson({ type: 'join', roomId: 'room-x', peer: { actorId: '' } })
    socket.pushClientJson({ type: 'join', roomId: 'room-x', peer: { actorId: 'a'.repeat(97) } })
    // 未加入房间前的 tx / sync-request / sync-snapshot 与未知类型应静默忽略
    socket.pushClientJson({ type: 'tx', transaction: { id: 't1' } })
    socket.pushClientJson({ type: 'sync-request' })
    socket.pushClientJson({ type: 'sync-snapshot', targetActorId: 'b', document: {} })
    socket.pushClientJson({ type: 'unknown-type' })

    const msgs = socket.decodeServerJsonMessages()
    expect(msgs).toHaveLength(8)
    expect(msgs.every((m) => m.type === 'error')).toBe(true)
    expect(relay.getRoomCount()).toBe(0)
    expect(relay.getRoomPeers('room-x')).toEqual([])
  })

  it('覆盖默认 peer 名称颜色、同 actorId 去重、切房广播、显式 sync-request 与 sync-snapshot 边界', () => {
    const relay = createCollabRelayServer()
    const a1 = connectFakeClient(relay)
    const a2 = connectFakeClient(relay)
    const b = connectFakeClient(relay)

    // 省略 name/color 时走默认回退
    a1.socket.pushClientJson({
      type: 'join',
      roomId: 'r1',
      peer: { actorId: 'actor-alpha-1234' },
    })
    // 同一 actorId 第二条连接加入同房间，getRoomPeers 应按 actorId 去重
    a2.socket.pushClientJson({
      type: 'join',
      roomId: 'r1',
      peer: { actorId: 'actor-alpha-1234', name: 'Alpha', color: '#111111' },
    })
    expect(relay.getRoomPeers('r1')).toHaveLength(1)
    expect(relay.getRoomPeers('r1')[0]?.actorId).toBe('actor-alpha-1234')

    // 房间内只有同 actorId 时显式 sync-request 不应回传给自身
    a1.socket.pushClientJson({ type: 'sync-request' })

    // 非法 tx / 缺失 targetActorId 的 sync-snapshot 被忽略
    a1.socket.pushClientJson({ type: 'tx', transaction: 'invalid' })
    a1.socket.pushClientJson({ type: 'sync-snapshot', targetActorId: '' })

    // b 加入 r1 后主动发起显式 sync-request，并由 a1 回复非数组 transactions 的 sync-snapshot
    b.socket.pushClientJson({
      type: 'join',
      roomId: 'r1',
      peer: { actorId: 'actor-beta', name: 'Beta', color: '#222222' },
    })
    b.socket.pushClientJson({ type: 'sync-request' })
    const a1Msgs = a1.socket.decodeServerJsonMessages()
    expect(a1Msgs.filter((m) => m.type === 'sync-request').length).toBeGreaterThanOrEqual(2)

    a1.socket.pushClientJson({
      type: 'sync-snapshot',
      targetActorId: 'actor-beta',
      document: { id: 'd1' },
      transactions: 'not-an-array',
    })
    const bSnap = b.socket.decodeServerJsonMessages().find((m) => m.type === 'sync-snapshot')
    expect(bSnap?.transactions).toEqual([])

    // b 切换到 r2：离开 r1 并触发 r1 presence 广播，同时建立 r2
    b.socket.pushClientJson({
      type: 'join',
      roomId: 'r2',
      peer: { actorId: 'actor-beta', name: 'Beta', color: '#222222' },
    })
    expect(relay.getRoomCount()).toBe(2)
    expect(relay.getRoomPeers('r1')).toHaveLength(1)
    expect(relay.getRoomPeers('r2')).toHaveLength(1)

    // 通过 error / end / sendJson 写失败与 closeAll 清理全部连接与房间
    a1.socket.emit('end')
    a2.socket.emit('error', new Error('reset'))
    expect(relay.getRoomCount()).toBe(1)

    // 不可写套接字跳过发送；closeAll 忽略 write 异常并清空房间
    b.socket.writable = false
    b.socket.pushClientJson({ type: 'ping' })
    b.socket.writable = true
    b.socket.throwOnWrite = true
    relay.closeAll()
    expect(relay.getRoomCount()).toBe(0)
    expect(b.socket.destroyed).toBe(true)
  })
})
