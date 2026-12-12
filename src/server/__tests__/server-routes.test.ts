import { randomBytes } from 'node:crypto'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import {
  createServer as createHttpServer,
  request as httpRequest,
  type IncomingMessage,
  type Server,
} from 'node:http'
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
  const upstreamServers: Server[] = []
  const tempDirs: string[] = []
  const previousAssetDir = process.env.GENERATED_ASSET_DIR

  afterEach(async () => {
    while (servers.length > 0) {
      const instance = servers.pop()!
      instance.relay.closeAll()
      await new Promise<void>((done) => instance.server.close(() => done()))
    }
    while (upstreamServers.length > 0) {
      const upstream = upstreamServers.pop()!
      await new Promise<void>((done) => upstream.close(() => done()))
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
    const instance = createAgenticServer(env, {
      ignoreStoredProviderConfig: true,
      ...(staticDir ? { staticDir } : {}),
    })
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

    const embeddingsUnconfigured = await fetch(`${base}/api/embeddings`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ input: ['画布节点'] }),
    })
    expect(embeddingsUnconfigured.status).toBe(503)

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

  it('/api/embeddings 校验请求体与 512KB 上限，并支持 EMBEDDING_* 及 OPENAI_* 回退转发', async () => {
    let lastAuthHeader = ''
    let lastRequestedModel = ''
    const upstream = createHttpServer((req, res) => {
      if (req.url === '/v1/embeddings' && req.method === 'POST') {
        lastAuthHeader = String(req.headers.authorization ?? '')
        const chunks: Buffer[] = []
        req.on('data', (c: Buffer) => chunks.push(c))
        req.on('end', () => {
          const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
            input: string[]
            model: string
          }
          lastRequestedModel = parsed.model
          res.statusCode = 200
          res.setHeader('content-type', 'application/json')
          res.end(
            JSON.stringify({
              model: parsed.model,
              data: parsed.input.map((_, idx) => ({
                index: idx,
                embedding: [0.25, 0.75, idx + 0.1],
              })),
            }),
          )
        })
        return
      }
      res.statusCode = 404
      res.end()
    })
    upstreamServers.push(upstream)
    await new Promise<void>((done) => upstream.listen(0, '127.0.0.1', () => done()))
    const upstreamPort = (upstream.address() as AddressInfo).port

    const { port } = await startServer({
      OPENAI_API_KEY: 'sk-fallback-openai',
      OPENAI_BASE_URL: `http://127.0.0.1:${upstreamPort}/v1`,
      EMBEDDING_MODEL: 'custom-embed-v1',
    })
    const base = `http://127.0.0.1:${port}`

    // 参数缺失返回 400
    const badReq = await fetch(`${base}/api/embeddings`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ input: [] }),
    })
    expect(badReq.status).toBe(400)

    // 超过 512KB 请求体返回 413
    const hugeBody = JSON.stringify({ input: ['x'.repeat(530 * 1024)] })
    const tooLarge = await fetch(`${base}/api/embeddings`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: hugeBody,
    })
    expect(tooLarge.status).toBe(413)

    // 正常转发并回退使用 OPENAI_API_KEY / OPENAI_BASE_URL
    const okRes = await fetch(`${base}/api/embeddings`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ input: ['网关鉴权', '缓存同步'] }),
    })
    expect(okRes.status).toBe(200)
    expect(lastAuthHeader).toBe('Bearer sk-fallback-openai')
    expect(lastRequestedModel).toBe('custom-embed-v1')
    const payload = (await okRes.json()) as {
      model: string
      embeddings: number[][]
    }
    expect(payload.model).toBe('custom-embed-v1')
    expect(payload.embeddings).toHaveLength(2)
    expect(payload.embeddings[0]).toEqual([0.25, 0.75, 0.1])
  })

  it('挂载 /api/db/* SQLite 持久化路由并在 /api/health 返回数据库摘要', async () => {
    const { port } = await startServer()
    const base = `http://127.0.0.1:${port}`

    const healthRes = await fetch(`${base}/api/health`)
    expect(healthRes.status).toBe(200)
    const health = (await healthRes.json()) as {
      ok: boolean
      db: { ok: boolean; schemaVersion: number; counts: { sessions: number } }
    }
    expect(health.ok).toBe(true)
    expect(health.db.ok).toBe(true)
    expect(health.db.schemaVersion).toBeGreaterThanOrEqual(1)

    const putRes = await fetch(`${base}/api/db/sessions`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        activeId: 'srv-1',
        sessions: [
          {
            id: 'srv-1',
            title: '服务端画布',
            document: {
              schemaVersion: 1,
              id: 'doc-srv-1',
              title: '服务端画布',
              elements: {},
              createdAt: 1000,
              updatedAt: 1000,
            },
            transactions: [],
            updatedAt: 1000,
          },
        ],
      }),
    })
    expect(putRes.status).toBe(200)

    const getRes = await fetch(`${base}/api/db/sessions`)
    expect(getRes.status).toBe(200)
    const loaded = (await getRes.json()) as { activeId: string; sessions: Array<{ id: string }> }
    expect(loaded.activeId).toBe('srv-1')
    expect(loaded.sessions.map((s) => s.id)).toEqual(['srv-1'])
  })
})
