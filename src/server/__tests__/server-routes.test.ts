import { randomBytes } from 'node:crypto'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { request as httpRequest, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join, resolve } from 'node:path'
import type { Duplex } from 'node:stream'
import { afterEach, describe, expect, it } from 'vitest'
import {
  WS_OPCODE,
  WsFrameDecoder,
  computeWsAcceptKey,
  createAgenticServer,
  encodeWsFrame,
  encodeWsText,
  saveGeneratedAsset,
} from '../index.js'

const SCRATCH_TEST_ROOT = resolve(process.cwd(), 'scratch')

function openWsClient(
  port: number,
  path: string = '/ws/collab',
): Promise<{
  sendJson: (payload: Record<string, unknown>) => void
  nextMessage: () => Promise<Record<string, unknown>>
  close: () => void
}> {
  return new Promise((resolveConn, rejectConn) => {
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
    req.on('error', rejectConn)
    req.on('upgrade', (res: IncomingMessage, socket: Duplex, head: Buffer) => {
      if (res.headers['sec-websocket-accept'] !== computeWsAcceptKey(secKey)) {
        socket.destroy()
        rejectConn(new Error('WebSocket accept header mismatch'))
        return
      }
      const decoder = new WsFrameDecoder()
      const queue: Record<string, unknown>[] = []
      const waiters: Array<(msg: Record<string, unknown>) => void> = []
      const onData = (chunk: Buffer): void => {
        if (chunk.length === 0) return
        for (const frame of decoder.push(chunk)) {
          if (frame.opcode === WS_OPCODE.TEXT) {
            const parsed = JSON.parse(frame.payload.toString('utf8')) as Record<string, unknown>
            const waiter = waiters.shift()
            if (waiter !== undefined) waiter(parsed)
            else queue.push(parsed)
          }
        }
      }
      socket.on('data', onData)
      if (head.length > 0) onData(head)

      resolveConn({
        sendJson(payload: Record<string, unknown>): void {
          socket.write(encodeWsText(JSON.stringify(payload), true))
        },
        nextMessage(): Promise<Record<string, unknown>> {
          const item = queue.shift()
          if (item !== undefined) return Promise.resolve(item)
          return new Promise((resolveMsg, rejectMsg) => {
            const timer = setTimeout(() => rejectMsg(new Error('WebSocket 消息超时')), 2000)
            waiters.push((msg) => {
              clearTimeout(timer)
              resolveMsg(msg)
            })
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

function sendRawHttpGet(
  port: number,
  rawPath: string,
): Promise<{ statusCode: number; body: string }> {
  return new Promise((resolveRes, rejectRes) => {
    const req = httpRequest({ host: '127.0.0.1', port, path: rawPath, method: 'GET' }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('end', () => {
        resolveRes({
          statusCode: res.statusCode ?? 0,
          body: Buffer.concat(chunks).toString('utf8'),
        })
      })
    })
    req.on('error', rejectRes)
    req.end()
  })
}

describe('createAgenticServer 全量路由与静态资源托管', () => {
  const servers: Array<ReturnType<typeof createAgenticServer>> = []
  const tempDirs: string[] = []
  const previousAssetDir = process.env.GENERATED_ASSET_DIR

  afterEach(async () => {
    while (servers.length > 0) {
      const instance = servers.pop()!
      instance.relay.closeAll()
      await new Promise<void>((done) => instance.server.close(() => done()))
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!
      await rm(dir, { recursive: true, force: true })
    }
    if (previousAssetDir === undefined) {
      delete process.env.GENERATED_ASSET_DIR
    } else {
      process.env.GENERATED_ASSET_DIR = previousAssetDir
    }
  })

  async function startServer(
    env: Record<string, string | undefined> = {},
    staticDir?: string,
  ): Promise<{ port: number; instance: ReturnType<typeof createAgenticServer> }> {
    const instance = createAgenticServer(env, staticDir ? { staticDir } : undefined)
    servers.push(instance)
    await new Promise<void>((done) => instance.server.listen(0, '127.0.0.1', () => done()))
    const addr = instance.server.address() as AddressInfo
    return { port: addr.port, instance }
  }

  async function makeScratchDir(prefix: string): Promise<string> {
    const dir = join(
      SCRATCH_TEST_ROOT,
      `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    )
    await mkdir(dir, { recursive: true })
    tempDirs.push(dir)
    return dir
  }

  it('挂载全部 /api/* 路由并返回一致的参数校验与未配置状态码', async () => {
    const assetDir = await makeScratchDir('assets')
    process.env.GENERATED_ASSET_DIR = assetDir

    const { port } = await startServer({})
    const base = `http://127.0.0.1:${port}`

    const health = await fetch(`${base}/api/health`)
    expect(health.status).toBe(200)
    expect((await health.json()) as { ok: boolean }).toMatchObject({
      ok: true,
      wsPath: '/ws/collab',
    })

    const imgMissingUrl = await fetch(`${base}/api/image`)
    expect(imgMissingUrl.status).toBe(400)

    const imgGenUnconfigured = await fetch(`${base}/api/image-gen`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prompt: 'a mountain', width: 512, height: 512 }),
    })
    expect(imgGenUnconfigured.status).toBe(503)

    const visionUnconfigured = await fetch(`${base}/api/vision`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ imageUrl: 'https://example.com/demo.png' }),
    })
    expect(visionUnconfigured.status).toBe(503)

    const envImgMethodCheck = await fetch(`${base}/api/environment-image`, { method: 'GET' })
    expect(envImgMethodCheck.status).toBe(405)

    const missingAsset = await fetch(`${base}/api/generated/not-exists.png`)
    expect(missingAsset.status).toBe(404)

    // 验证已生成图片资产可被正确读取返回
    const sampleBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 1, 2, 3])
    const saved = await saveGeneratedAsset(sampleBytes, 'image/png')
    const assetRes = await fetch(`${base}${saved.url}`)
    expect(assetRes.status).toBe(200)
    expect(assetRes.headers.get('content-type')).toBe('image/png')
    expect(assetRes.headers.get('x-content-type-options')).toBe('nosniff')
    const received = new Uint8Array(await assetRes.arrayBuffer())
    expect(Array.from(received)).toEqual(Array.from(sampleBytes))

    const unknownApi = await fetch(`${base}/api/does-not-exist`)
    expect(unknownApi.status).toBe(404)
  })

  it('staticDir 托管前端构建产物、支持 SPA 路由回退并拦截目录越界，同时共存 /ws/collab', async () => {
    const distDir = await makeScratchDir('dist')
    await mkdir(join(distDir, 'assets'), { recursive: true })
    await writeFile(
      join(distDir, 'index.html'),
      '<!doctype html><html><body>OK</body></html>',
      'utf8',
    )
    await writeFile(join(distDir, 'assets', 'app.js'), 'console.log("ok");', 'utf8')

    const { port } = await startServer({}, distDir)
    const base = `http://127.0.0.1:${port}`

    const homeRes = await fetch(`${base}/`)
    expect(homeRes.status).toBe(200)
    expect(homeRes.headers.get('content-type')).toContain('text/html')
    expect(await homeRes.text()).toContain('OK')

    const jsRes = await fetch(`${base}/assets/app.js`)
    expect(jsRes.status).toBe(200)
    expect(jsRes.headers.get('content-type')).toContain('application/javascript')
    expect(await jsRes.text()).toContain('console.log("ok")')

    const headRes = await fetch(`${base}/assets/app.js`, { method: 'HEAD' })
    expect(headRes.status).toBe(200)
    expect(await headRes.text()).toBe('')

    // 无扩展名的单页路由回退至 index.html
    const spaRes = await fetch(`${base}/canvas/room-42`)
    expect(spaRes.status).toBe(200)
    expect(spaRes.headers.get('content-type')).toContain('text/html')
    expect(await spaRes.text()).toContain('OK')

    // 未命中任何静态资源的未知 api 路由不回退为 HTML
    const apiMissRes = await fetch(`${base}/api/non-existent`)
    expect(apiMissRes.status).toBe(404)
    expect(apiMissRes.headers.get('content-type')).toContain('application/json')

    // 目录穿越探针（编码路径与原始未编码路径）均不得越界读取上级文件
    const encodedRawTraversal = await sendRawHttpGet(port, '/%2e%2e/package.json')
    expect(encodedRawTraversal.statusCode).toBe(403)
    const backslashTraversal = await sendRawHttpGet(port, '/assets/..%5c..%5cpackage.json')
    expect(backslashTraversal.statusCode).toBe(403)
    const rawTraversal = await sendRawHttpGet(port, '/../../package.json')
    expect(rawTraversal.statusCode).toBe(403)

    // 静态页面托管期间同端口 /ws/collab 协同中继依然正常升级工作
    const wsA = await openWsClient(port)
    const wsB = await openWsClient(port)
    wsA.sendJson({
      type: 'join',
      roomId: 'room-host',
      peer: { actorId: 'peer-1', name: '成员一', color: '#38bdf8' },
    })
    await wsA.nextMessage()
    await wsA.nextMessage()

    wsB.sendJson({
      type: 'join',
      roomId: 'room-host',
      peer: { actorId: 'peer-2', name: '成员二', color: '#a78bfa' },
    })
    await wsB.nextMessage()
    const presenceB = await wsB.nextMessage()
    expect(presenceB.type).toBe('presence')
    expect(presenceB.peers).toHaveLength(2)

    wsA.close()
    wsB.close()
  })
})
