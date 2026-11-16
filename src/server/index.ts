/**
 * Node 服务端宿主入口 (D5 单包形态, D7/D17 同进程承载协同中继与模型代理)
 *
 * 职责划分:
 * - 协同中继 `/ws/collab` 与宿主进程生命周期: 成员 A
 * - 模型代理 `/api/openai/*`、`/api/anthropic/*` 与联网检索 `/api/web-search`: 成员 B
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { URL, fileURLToPath } from 'node:url'
import { COLLAB_WS_PATH, createCollabRelayServer, type CollabRelayServer } from './collab-relay.js'
import { handleProviderProxy, type ProviderProxyOptions } from './provider-proxy.js'
import { handleWebSearch, type WebSearchOptions } from './web-search.js'

export * from './ws-codec.js'
export * from './collab-relay.js'
export * from './provider-proxy.js'
export * from './web-search.js'

export interface AgenticServerInstance {
  readonly server: Server
  readonly relay: CollabRelayServer
}

async function readBody(request: IncomingMessage): Promise<ArrayBuffer | undefined> {
  const chunks: Buffer[] = []
  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  }
  if (chunks.length === 0) return undefined
  const merged = Buffer.concat(chunks)
  return merged.buffer.slice(
    merged.byteOffset,
    merged.byteOffset + merged.byteLength,
  ) as ArrayBuffer
}

function toWebHeaders(request: IncomingMessage): Headers {
  const headers = new Headers()
  for (const [key, value] of Object.entries(request.headers)) {
    if (typeof value === 'string') headers.set(key, value)
    else if (Array.isArray(value)) headers.set(key, value.join(','))
  }
  return headers
}

/** 创建包含 `/ws/collab` 协同中继与 `/api/*` 代理的 HTTP Server 实例 */
export function createAgenticServer(
  env: Readonly<Record<string, string | undefined>> = process.env,
): AgenticServerInstance {
  const relay = createCollabRelayServer()

  const proxyOpts: ProviderProxyOptions = {
    ...(env.OPENAI_API_KEY ? { openaiKey: env.OPENAI_API_KEY } : {}),
    ...(env.ANTHROPIC_API_KEY ? { anthropicKey: env.ANTHROPIC_API_KEY } : {}),
    ...(env.OPENAI_BASE_URL ? { openaiBaseURL: env.OPENAI_BASE_URL } : {}),
    ...(env.ANTHROPIC_BASE_URL ? { anthropicBaseURL: env.ANTHROPIC_BASE_URL } : {}),
  }

  const searchOpts: WebSearchOptions = {
    ...(env.OPENAI_API_KEY ? { apiKey: env.OPENAI_API_KEY } : {}),
    ...(env.WEB_SEARCH_BASE_URL ? { baseURL: env.WEB_SEARCH_BASE_URL } : {}),
    ...(env.WEB_SEARCH_MODEL ? { model: env.WEB_SEARCH_MODEL } : {}),
  }

  const server = createServer(async (request: IncomingMessage, response: ServerResponse) => {
    const url = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`)

    if (url.pathname === '/api/health') {
      response.statusCode = 200
      response.setHeader('content-type', 'application/json')
      response.end(
        JSON.stringify({
          ok: true,
          wsPath: COLLAB_WS_PATH,
          activeRooms: relay.getRoomCount(),
        }),
      )
      return
    }

    if (url.pathname === '/api/web-search') {
      const body = await readBody(request)
      if (body !== undefined && body.byteLength > 64 * 1024) {
        response.statusCode = 413
        response.setHeader('content-type', 'application/json')
        response.end(JSON.stringify({ error: '搜索请求体过大' }))
        return
      }
      const webRes = await handleWebSearch(
        new Request(url, {
          method: request.method ?? 'POST',
          headers: toWebHeaders(request),
          body: body === undefined ? undefined : new Blob([body]),
        }),
        searchOpts,
      )
      response.statusCode = webRes.status
      webRes.headers.forEach((val, key) => response.setHeader(key, val))
      response.end(Buffer.from(await webRes.arrayBuffer()))
      return
    }

    if (url.pathname.startsWith('/api/openai/') || url.pathname.startsWith('/api/anthropic/')) {
      const body = await readBody(request)
      const proxyRes = await handleProviderProxy(
        new Request(url, {
          method: request.method ?? 'POST',
          headers: toWebHeaders(request),
          body: body === undefined ? undefined : new Blob([body]),
        }),
        proxyOpts,
      )
      response.statusCode = proxyRes.status
      proxyRes.headers.forEach((val, key) => response.setHeader(key, val))
      if (proxyRes.body === null) {
        response.end()
        return
      }
      const reader = proxyRes.body.getReader()
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        response.write(value)
      }
      response.end()
      return
    }

    response.statusCode = 404
    response.setHeader('content-type', 'application/json')
    response.end(JSON.stringify({ error: 'not found' }))
  })

  server.on('upgrade', (request, socket, head) => {
    const handled = relay.handleUpgrade(request, socket, head)
    if (!handled) {
      socket.destroy()
    }
  })

  return { server, relay }
}

// 直接通过 node 运行本模块时启动独立监听进程
const isMainModule =
  process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]

if (isMainModule) {
  const port = Number(process.env.PORT ?? 8787)
  const { server } = createAgenticServer(process.env)
  server.listen(port, () => {
    process.stdout.write(`agentic-canvas server listening on http://localhost:${port}\n`)
  })
}
