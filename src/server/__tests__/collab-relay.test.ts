import { randomBytes } from 'node:crypto'
import { request as httpRequest, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Duplex } from 'node:stream'
import { afterEach, describe, expect, it } from 'vitest'
import {
  WS_OPCODE,
  WsFrameDecoder,
  computeWsAcceptKey,
  createAgenticServer,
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
    // 手工构造 2 个分片: 第一帧 FIN=0 opcode=TEXT, 第二帧 FIN=1 opcode=CONTINUATION
    const frag1 = Buffer.from([0x01, 0x05, ...Buffer.from('hello')])
    const frag2 = Buffer.from([0x80, 0x06, ...Buffer.from('-world')])
    const decoded = decoder.push(Buffer.concat([frag1, frag2]))
    expect(decoded).toHaveLength(1)
    expect(decoded[0]?.opcode).toBe(WS_OPCODE.TEXT)
    expect(decoded[0]?.payload.toString('utf8')).toBe('hello-world')

    const oversized = encodeWsFrame(WS_OPCODE.TEXT, Buffer.alloc(256, 0x42), false)
    expect(() => decoder.push(oversized)).toThrow(/超过上限/)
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
