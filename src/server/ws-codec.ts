/**
 * 零外部依赖的 RFC 6455 WebSocket 握手与帧编解码器
 *
 * 职责归属: 成员 A (协同通道服务端基础设施, D5, D17)
 * 设计说明:
 * - 仅依赖 Node 标准库 `node:crypto` 与 `Buffer`, 不引入第三方包
 * - 支持文本帧(0x1)、延续分片帧(0x0)、关闭帧(0x8)、Ping(0x9)/Pong(0xA)
 * - 严格限制单帧与重组后消息的最大负载字节数, 防止异常大包耗尽服务端内存
 */

import { createHash, randomBytes } from 'node:crypto'
import type { Duplex } from 'node:stream'

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'

/** 默认最大消息体积: 2 MiB */
export const DEFAULT_MAX_PAYLOAD_BYTES = 2 * 1024 * 1024

export const WS_OPCODE = {
  CONTINUATION: 0x0,
  TEXT: 0x1,
  BINARY: 0x2,
  CLOSE: 0x8,
  PING: 0x9,
  PONG: 0xa,
} as const

export interface DecodedWsFrame {
  readonly opcode: number
  readonly payload: Buffer
}

/** 计算 RFC 6455 Sec-WebSocket-Accept 响应摘要 */
export function computeWsAcceptKey(secWebSocketKey: string): string {
  return createHash('sha1').update(`${secWebSocketKey.trim()}${WS_GUID}`).digest('base64')
}

/** 向升级套接字写入 101 Switching Protocols 握手响应 */
export function writeWsHandshake(socket: Duplex, secWebSocketKey: string): void {
  const accept = computeWsAcceptKey(secWebSocketKey)
  const headers = [
    'HTTP/1.1 101 Switching Protocols',
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Accept: ${accept}`,
    '\r\n',
  ]
  socket.write(headers.join('\r\n'))
}

/**
 * 编码单帧 WebSocket 数据
 *
 * @param opcode 帧操作码(默认文本帧 0x1)
 * @param payload 负载字节
 * @param mask 是否执行客户端掩码(服务端发往浏览器为 false; 测试客户端发往服务端为 true)
 */
export function encodeWsFrame(
  opcode: number,
  payload: Buffer = Buffer.alloc(0),
  mask: boolean = false,
): Buffer {
  const length = payload.length
  const maskBit = mask ? 0x80 : 0x00
  let headerLength = 2
  if (length >= 126 && length <= 0xffff) {
    headerLength += 2
  } else if (length > 0xffff) {
    headerLength += 8
  }
  const maskKeyLength = mask ? 4 : 0
  const frame = Buffer.allocUnsafe(headerLength + maskKeyLength + length)

  // 首字节: FIN=1 + opcode
  frame[0] = 0x80 | (opcode & 0x0f)

  let offset = 2
  if (length < 126) {
    frame[1] = maskBit | length
  } else if (length <= 0xffff) {
    frame[1] = maskBit | 126
    frame.writeUInt16BE(length, offset)
    offset += 2
  } else {
    frame[1] = maskBit | 127
    frame.writeBigUInt64BE(BigInt(length), offset)
    offset += 8
  }

  if (mask) {
    const maskKey = randomBytes(4)
    maskKey.copy(frame, offset)
    offset += 4
    for (let index = 0; index < length; index += 1) {
      frame[offset + index] = (payload[index] ?? 0) ^ (maskKey[index & 3] ?? 0)
    }
  } else {
    payload.copy(frame, offset)
  }

  return frame
}

/** 快捷编码 UTF-8 文本帧 */
export function encodeWsText(text: string, mask: boolean = false): Buffer {
  return encodeWsFrame(WS_OPCODE.TEXT, Buffer.from(text, 'utf8'), mask)
}

/**
 * 流式 WebSocket 帧解码器: 处理 TCP 粘包、半包与多帧分片重组
 */
export class WsFrameDecoder {
  private buffer: Buffer = Buffer.alloc(0)
  private fragmentOpcode: number | null = null
  private fragments: Buffer[] = []
  private fragmentBytes = 0
  private readonly maxPayloadBytes: number

  constructor(maxPayloadBytes: number = DEFAULT_MAX_PAYLOAD_BYTES) {
    this.maxPayloadBytes = maxPayloadBytes
  }

  push(chunk: Buffer): DecodedWsFrame[] {
    if (chunk.length === 0) return []
    this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk])

    const output: DecodedWsFrame[] = []

    while (this.buffer.length >= 2) {
      const byte0 = this.buffer[0]!
      const byte1 = this.buffer[1]!
      const fin = (byte0 & 0x80) !== 0
      const opcode = byte0 & 0x0f
      const masked = (byte1 & 0x80) !== 0
      let payloadLength = byte1 & 0x7f
      let offset = 2

      if (payloadLength === 126) {
        if (this.buffer.length < offset + 2) break
        payloadLength = this.buffer.readUInt16BE(offset)
        offset += 2
      } else if (payloadLength === 127) {
        if (this.buffer.length < offset + 8) break
        const bigLength = this.buffer.readBigUInt64BE(offset)
        if (bigLength > BigInt(this.maxPayloadBytes)) {
          throw new Error(`WebSocket 帧负载超过上限 (${this.maxPayloadBytes} bytes)`)
        }
        payloadLength = Number(bigLength)
        offset += 8
      }

      if (payloadLength > this.maxPayloadBytes) {
        throw new Error(`WebSocket 帧负载超过上限 (${this.maxPayloadBytes} bytes)`)
      }

      const maskLength = masked ? 4 : 0
      const totalFrameLength = offset + maskLength + payloadLength
      if (this.buffer.length < totalFrameLength) {
        break
      }

      const payload = Buffer.from(
        this.buffer.subarray(offset + maskLength, offset + maskLength + payloadLength),
      )
      if (masked) {
        const maskKey = this.buffer.subarray(offset, offset + 4)
        for (let index = 0; index < payload.length; index += 1) {
          payload[index] = (payload[index] ?? 0) ^ (maskKey[index & 3] ?? 0)
        }
      }

      this.buffer = this.buffer.subarray(totalFrameLength)

      // 控制帧(Close / Ping / Pong)不得分片, 直接原样输出
      if (opcode >= 0x8) {
        output.push({ opcode, payload })
        continue
      }

      if (opcode === WS_OPCODE.CONTINUATION) {
        if (this.fragmentOpcode === null) {
          throw new Error('收到孤立的 WebSocket continuation 帧')
        }
        this.fragmentBytes += payload.length
        if (this.fragmentBytes > this.maxPayloadBytes) {
          throw new Error(`WebSocket 分片重组消息超过上限 (${this.maxPayloadBytes} bytes)`)
        }
        this.fragments.push(payload)
        if (fin) {
          output.push({
            opcode: this.fragmentOpcode,
            payload: Buffer.concat(this.fragments),
          })
          this.fragmentOpcode = null
          this.fragments = []
          this.fragmentBytes = 0
        }
      } else if (!fin) {
        this.fragmentOpcode = opcode
        this.fragments = [payload]
        this.fragmentBytes = payload.length
      } else {
        output.push({ opcode, payload })
      }
    }

    return output
  }
}
