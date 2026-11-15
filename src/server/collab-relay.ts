/**
 * 协同通道轻量 WebSocket 纯中继服务 (A6, D17)
 *
 * 职责边界(严格遵循 D17):
 * 1. 房间管理: 客户端按 roomId(画布 ID)加入/离开房间, 房间空置自动回收
 * 2. 在线列表: 维护每个房间的在线成员元数据(actorId/name/color)并实时广播 presence
 * 3. 纯中继转发: 原样向同房间其他成员转发归因事务(`tx`)及初连状态同步(`sync-request`/`sync-snapshot`)
 * 4. 零业务逻辑: 服务端不解析或改写画布元素, 结构校验与 LWW 冲突收敛统一在客户端 Store 边界执行
 */

import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import { URL } from 'node:url'
import {
  WS_OPCODE,
  WsFrameDecoder,
  encodeWsFrame,
  encodeWsText,
  writeWsHandshake,
} from './ws-codec.js'

export const COLLAB_WS_PATH = '/ws/collab'

export interface RelayPeerInfo {
  readonly actorId: string
  readonly name: string
  readonly color: string
}

interface RelayConnection {
  readonly id: string
  readonly socket: Duplex
  roomId: string | null
  peer: RelayPeerInfo | null
  closed: boolean
}

export interface CollabRelayServer {
  /**
   * 处理 HTTP Upgrade 请求。
   * 当请求路径匹配 `/ws/collab` 时完成握手并返回 `true`;
   * 不匹配时不做任何写入并返回 `false`, 确保不干扰同进程的 Vite HMR WebSocket。
   */
  handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): boolean
  /** 当前活跃房间数(供健康检查与测试断言) */
  getRoomCount(): number
  /** 获取指定房间在线成员列表快照 */
  getRoomPeers(roomId: string): readonly RelayPeerInfo[]
  /** 主动关闭全部连接 */
  closeAll(): void
}

let nextConnSeq = 0

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function sanitizePeer(raw: unknown): RelayPeerInfo | null {
  if (!isPlainRecord(raw)) return null
  const actorId = typeof raw.actorId === 'string' ? raw.actorId.trim() : ''
  const name = typeof raw.name === 'string' ? raw.name.trim() : ''
  const color = typeof raw.color === 'string' ? raw.color.trim() : '#0ea5e9'
  if (!actorId || actorId.length > 96) return null
  return {
    actorId,
    name: (name || actorId.slice(0, 8)).slice(0, 32),
    color: color.slice(0, 32),
  }
}

export function createCollabRelayServer(): CollabRelayServer {
  const rooms = new Map<string, Set<RelayConnection>>()
  const allConnections = new Set<RelayConnection>()

  const sendJson = (conn: RelayConnection, message: Record<string, unknown>): void => {
    if (conn.closed || conn.socket.destroyed || !conn.socket.writable) return
    try {
      conn.socket.write(encodeWsText(JSON.stringify(message)))
    } catch {
      cleanupConnection(conn)
    }
  }

  const broadcastPresence = (roomId: string): void => {
    const members = rooms.get(roomId)
    if (!members || members.size === 0) return
    const peerByActor = new Map<string, RelayPeerInfo>()
    for (const member of members) {
      if (member.peer !== null) {
        peerByActor.set(member.peer.actorId, member.peer)
      }
    }
    const peers = Array.from(peerByActor.values())
    for (const member of members) {
      sendJson(member, { type: 'presence', roomId, peers })
    }
  }

  const leaveCurrentRoom = (conn: RelayConnection): void => {
    const previousRoom = conn.roomId
    if (previousRoom === null) return
    conn.roomId = null
    const members = rooms.get(previousRoom)
    if (!members) return
    members.delete(conn)
    if (members.size === 0) {
      rooms.delete(previousRoom)
    } else {
      broadcastPresence(previousRoom)
    }
  }

  const cleanupConnection = (conn: RelayConnection): void => {
    if (conn.closed) return
    conn.closed = true
    allConnections.delete(conn)
    leaveCurrentRoom(conn)
    if (!conn.socket.destroyed) {
      conn.socket.destroy()
    }
  }

  const handleClientMessage = (conn: RelayConnection, rawText: string): void => {
    let parsed: unknown
    try {
      parsed = JSON.parse(rawText)
    } catch {
      sendJson(conn, { type: 'error', message: '协同消息必须是合法 JSON' })
      return
    }
    if (!isPlainRecord(parsed) || typeof parsed.type !== 'string') {
      sendJson(conn, { type: 'error', message: '协同消息缺少 type 字段' })
      return
    }

    switch (parsed.type) {
      case 'ping': {
        sendJson(conn, { type: 'pong' })
        return
      }

      case 'join': {
        const roomId = typeof parsed.roomId === 'string' ? parsed.roomId.trim() : ''
        const peer = sanitizePeer(parsed.peer)
        if (!roomId || roomId.length > 128 || peer === null) {
          sendJson(conn, { type: 'error', message: 'join 消息缺少有效的 roomId 或 peer' })
          return
        }

        leaveCurrentRoom(conn)
        let members = rooms.get(roomId)
        const existingHost =
          members !== undefined
            ? Array.from(members).find(
                (item) => item.peer !== null && item.peer.actorId !== peer.actorId,
              )
            : undefined

        if (!members) {
          members = new Set<RelayConnection>()
          rooms.set(roomId, members)
        }
        conn.roomId = roomId
        conn.peer = peer
        members.add(conn)

        sendJson(conn, { type: 'joined', roomId, actorId: peer.actorId })
        broadcastPresence(roomId)

        // 若房间内已有在线成员, 请求其中一位把当前文档/事务流同步给新加入成员
        if (existingHost !== undefined) {
          sendJson(existingHost, {
            type: 'sync-request',
            roomId,
            requesterActorId: peer.actorId,
          })
        }
        return
      }

      case 'tx': {
        if (conn.roomId === null || conn.peer === null) return
        const members = rooms.get(conn.roomId)
        if (!members || !isPlainRecord(parsed.transaction)) return
        for (const member of members) {
          if (member === conn) continue
          sendJson(member, {
            type: 'tx',
            roomId: conn.roomId,
            senderActorId: conn.peer.actorId,
            transaction: parsed.transaction,
          })
        }
        return
      }

      case 'sync-request': {
        if (conn.roomId === null || conn.peer === null) return
        const members = rooms.get(conn.roomId)
        if (!members) return
        const host = Array.from(members).find(
          (item) => item !== conn && item.peer !== null && item.peer.actorId !== conn.peer?.actorId,
        )
        if (host !== undefined) {
          sendJson(host, {
            type: 'sync-request',
            roomId: conn.roomId,
            requesterActorId: conn.peer.actorId,
          })
        }
        return
      }

      case 'sync-snapshot': {
        if (conn.roomId === null || conn.peer === null) return
        const targetActorId = typeof parsed.targetActorId === 'string' ? parsed.targetActorId : ''
        const members = rooms.get(conn.roomId)
        if (!members || !targetActorId) return
        for (const member of members) {
          if (member.peer?.actorId === targetActorId) {
            sendJson(member, {
              type: 'sync-snapshot',
              roomId: conn.roomId,
              senderActorId: conn.peer.actorId,
              document: parsed.document,
              transactions: Array.isArray(parsed.transactions) ? parsed.transactions : [],
            })
          }
        }
        return
      }

      default:
        return
    }
  }

  return {
    handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): boolean {
      const rawUrl = request.url ?? '/'
      let pathname = '/'
      try {
        pathname = new URL(rawUrl, `http://${request.headers.host ?? 'localhost'}`).pathname
      } catch {
        return false
      }

      if (pathname !== COLLAB_WS_PATH) {
        return false
      }

      const keyHeader = request.headers['sec-websocket-key']
      const secKey = Array.isArray(keyHeader) ? keyHeader[0] : keyHeader
      if (!secKey || typeof secKey !== 'string') {
        socket.write('HTTP/1.1 400 Bad Request\r\n\r\n')
        socket.destroy()
        return true
      }

      writeWsHandshake(socket, secKey)

      nextConnSeq += 1
      const conn: RelayConnection = {
        id: `conn-${nextConnSeq}`,
        socket,
        roomId: null,
        peer: null,
        closed: false,
      }
      allConnections.add(conn)

      const decoder = new WsFrameDecoder()

      const processChunk = (chunk: Buffer): void => {
        if (conn.closed) return
        let frames
        try {
          frames = decoder.push(chunk)
        } catch {
          try {
            socket.write(encodeWsFrame(WS_OPCODE.CLOSE))
          } catch {
            // 忽略写关闭帧异常
          }
          cleanupConnection(conn)
          return
        }

        for (const frame of frames) {
          if (frame.opcode === WS_OPCODE.CLOSE) {
            try {
              socket.write(encodeWsFrame(WS_OPCODE.CLOSE))
            } catch {
              // 忽略关闭帧回写异常
            }
            cleanupConnection(conn)
            return
          }
          if (frame.opcode === WS_OPCODE.PING) {
            try {
              socket.write(encodeWsFrame(WS_OPCODE.PONG, frame.payload))
            } catch {
              cleanupConnection(conn)
            }
            continue
          }
          if (frame.opcode === WS_OPCODE.TEXT) {
            handleClientMessage(conn, frame.payload.toString('utf8'))
          }
        }
      }

      socket.on('data', processChunk)
      socket.on('close', () => cleanupConnection(conn))
      socket.on('end', () => cleanupConnection(conn))
      socket.on('error', () => cleanupConnection(conn))

      if (head.length > 0) {
        processChunk(head)
      }

      return true
    },

    getRoomCount(): number {
      return rooms.size
    },

    getRoomPeers(roomId: string): readonly RelayPeerInfo[] {
      const members = rooms.get(roomId)
      if (!members) return []
      const peers: RelayPeerInfo[] = []
      const seen = new Set<string>()
      for (const member of members) {
        if (member.peer !== null && !seen.has(member.peer.actorId)) {
          seen.add(member.peer.actorId)
          peers.push(member.peer)
        }
      }
      return peers
    },

    closeAll(): void {
      for (const conn of Array.from(allConnections)) {
        try {
          conn.socket.write(encodeWsFrame(WS_OPCODE.CLOSE))
        } catch {
          // 忽略关闭异常
        }
        cleanupConnection(conn)
      }
      rooms.clear()
    },
  }
}
