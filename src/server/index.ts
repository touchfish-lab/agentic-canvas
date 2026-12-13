/**
 * Node 服务端宿主入口 (D5 单包形态, D7/D17 同进程承载协同中继、模型代理与静态产物托管)
 *
 * 职责划分:
 * - 协同中继 `/ws/collab`、静态产物托管与宿主进程生命周期: 成员 A
 * - 模型代理 `/api/openai/*`、`/api/anthropic/*`、联网检索与视觉生成接口: 成员 B / C
 */

import { createReadStream, existsSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { extname, isAbsolute, join, relative, resolve } from 'node:path'
import { URL, fileURLToPath } from 'node:url'
import { COLLAB_WS_PATH, createCollabRelayServer, type CollabRelayServer } from './collab-relay.js'
import { handleEmbeddings } from './embeddings.js'
import { handleEnvironmentImage } from './environment-image.js'
import { openGeneratedAsset } from './generated-assets.js'
import { handleImageGeneration, type ImageGenerationConfig } from './image-generation.js'
import { handleImageProxy } from './image-proxy.js'
import { PersistenceService } from './db/persistence-service.js'
import { handlePersistenceApi } from './persistence-api.js'
import {
  createProviderConfigStore,
  handleProviderModels,
  handleProviderSettings,
  handleProviderTest,
  handleWebSearchTest,
} from './provider-config.js'
import { handleProviderProxy } from './provider-proxy.js'
import { handleVision } from './vision.js'
import { handleWebSearch } from './web-search.js'

export * from './ws-codec.js'
export * from './collab-relay.js'
export * from './db/database.js'
export * from './db/repositories.js'
export * from './db/persistence-service.js'
export * from './persistence-api.js'
export * from './embeddings.js'
export * from './provider-config.js'
export * from './provider-proxy.js'
export * from './web-search.js'
export * from './image-proxy.js'
export * from './image-generation.js'
export * from './generated-assets.js'
export * from './environment-image.js'
export * from './vision.js'

export interface AgenticServerOptions {
  readonly staticDir?: string
  /** 可选自定义供应商配置文件路径（测试隔离用） */
  readonly providerConfigPath?: string
  /** 为 true 时忽略磁盘已有 `.data/provider-config.json`（测试/评测隔离用） */
  readonly ignoreStoredProviderConfig?: boolean
  /** 可选上游连通性测试 fetch 实现（测试注入用） */
  readonly providerFetchImpl?: typeof fetch
  /** 可选 SQLite 数据库文件路径（测试隔离可传 `:memory:`） */
  readonly dbPath?: string
  /** 可选注入持久化服务实例 */
  readonly persistenceService?: PersistenceService
}

export interface AgenticServerInstance {
  readonly server: Server
  readonly relay: CollabRelayServer
  readonly persistence: PersistenceService
}

const STATIC_MIME_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
}

function nonEmpty(value: string | undefined): string | undefined {
  return value !== undefined && value !== '' ? value : undefined
}

function sendJson(response: ServerResponse, statusCode: number, body: unknown): void {
  response.statusCode = statusCode
  response.setHeader('content-type', 'application/json')
  response.end(JSON.stringify(body))
}

async function readOptionalBody(request: IncomingMessage): Promise<ArrayBuffer | undefined> {
  const method = (request.method ?? 'GET').toUpperCase()
  if (method === 'GET' || method === 'HEAD') return undefined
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

function toWebRequest(request: IncomingMessage, url: URL, body?: ArrayBuffer): Request {
  const method = (request.method ?? 'GET').toUpperCase()
  const init: RequestInit = {
    method,
    headers: toWebHeaders(request),
    ...(body !== undefined && method !== 'GET' && method !== 'HEAD'
      ? { body: new Blob([body]) }
      : {}),
  }
  return new Request(url, init)
}

async function writeWebResponse(
  webRes: Response,
  response: ServerResponse,
  streamBody: boolean = false,
): Promise<void> {
  response.statusCode = webRes.status
  webRes.headers.forEach((val, key) => response.setHeader(key, val))
  if (webRes.body === null) {
    response.end()
    return
  }
  if (streamBody) {
    const reader = webRes.body.getReader()
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      response.write(value)
    }
    response.end()
    return
  }
  response.end(Buffer.from(await webRes.arrayBuffer()))
}

type StaticLookupResult =
  | { readonly kind: 'file'; readonly filePath: string; readonly contentType: string }
  | { readonly kind: 'forbidden' }
  | { readonly kind: 'invalid' }
  | { readonly kind: 'not-found' }

function mimeTypeFor(filePath: string): string {
  const ext = extname(filePath).toLowerCase()
  return STATIC_MIME_TYPES[ext] ?? 'application/octet-stream'
}

async function resolveStaticFile(rootDir: string, rawPath: string): Promise<StaticLookupResult> {
  let decoded: string
  try {
    decoded = decodeURIComponent(rawPath)
  } catch {
    return { kind: 'invalid' }
  }
  if (decoded.includes('\0')) return { kind: 'forbidden' }
  const segments = decoded.split(/[\\/]/)
  if (segments.includes('..')) return { kind: 'forbidden' }

  const trimmed = decoded.replace(/^\/+/, '')
  const candidate = decoded.endsWith('/')
    ? join(rootDir, trimmed, 'index.html')
    : resolve(rootDir, trimmed)
  const rel = relative(rootDir, candidate)
  if (rel.startsWith('..') || isAbsolute(rel)) return { kind: 'forbidden' }

  if (existsSync(candidate)) {
    const info = await stat(candidate)
    if (info.isFile()) {
      return { kind: 'file', filePath: candidate, contentType: mimeTypeFor(candidate) }
    }
    if (info.isDirectory()) {
      const nestedIndex = join(candidate, 'index.html')
      if (existsSync(nestedIndex)) {
        const nestedInfo = await stat(nestedIndex)
        if (nestedInfo.isFile()) {
          return { kind: 'file', filePath: nestedIndex, contentType: mimeTypeFor(nestedIndex) }
        }
      }
    }
  }

  // 无扩展名的单页路由统一回退到 index.html
  if (extname(decoded) === '') {
    const fallback = join(rootDir, 'index.html')
    if (existsSync(fallback)) {
      const fallbackInfo = await stat(fallback)
      if (fallbackInfo.isFile()) {
        return { kind: 'file', filePath: fallback, contentType: 'text/html; charset=utf-8' }
      }
    }
  }
  return { kind: 'not-found' }
}

/** 创建包含 `/ws/collab` 协同中继、全部 `/api/*` 代理与可选静态资源托管的 HTTP Server */
export function createAgenticServer(
  env: Readonly<Record<string, string | undefined>> = process.env,
  options?: AgenticServerOptions,
): AgenticServerInstance {
  const relay = createCollabRelayServer()
  const staticRoot =
    options?.staticDir !== undefined && options.staticDir !== ''
      ? resolve(options.staticDir)
      : undefined

  const providerConfig = createProviderConfigStore(env, {
    ...(options?.providerConfigPath !== undefined
      ? { configPath: options.providerConfigPath }
      : {}),
    ...(options?.ignoreStoredProviderConfig === true ? { ignoreStoredProviderConfig: true } : {}),
    ...(options?.providerFetchImpl !== undefined ? { fetchImpl: options.providerFetchImpl } : {}),
  })

  const ownsPersistence = options?.persistenceService === undefined
  const defaultTestDbPath =
    options?.dbPath === undefined &&
    nonEmpty(env.AGENTIC_DB_PATH) === undefined &&
    process.env.VITEST === 'true'
      ? ':memory:'
      : options?.dbPath
  const persistence =
    options?.persistenceService ??
    new PersistenceService({
      env,
      ...(defaultTestDbPath !== undefined ? { dbPath: defaultTestDbPath } : {}),
    })

  const imageGenOpts: ImageGenerationConfig = {
    ...(nonEmpty(env.COMFYUI_BASE_URL) ? { baseURL: env.COMFYUI_BASE_URL } : {}),
    ...(nonEmpty(env.COMFYUI_WORKFLOW_PATH) ? { workflowPath: env.COMFYUI_WORKFLOW_PATH } : {}),
  }

  const server = createServer(async (request: IncomingMessage, response: ServerResponse) => {
    try {
      const rawUrl = request.url ?? '/'
      const rawPath = rawUrl.split('?')[0] ?? '/'
      const url = new URL(rawUrl, `http://${request.headers.host ?? 'localhost'}`)
      const method = (request.method ?? 'GET').toUpperCase()

      if (url.pathname === '/api/health') {
        sendJson(response, 200, {
          ok: true,
          wsPath: COLLAB_WS_PATH,
          activeRooms: relay.getRoomCount(),
          db: persistence.getHealth(),
        })
        return
      }

      if (url.pathname === '/api/db' || url.pathname.startsWith('/api/db/')) {
        const body = await readOptionalBody(request)
        if (body !== undefined && body.byteLength > 10 * 1024 * 1024) {
          sendJson(response, 413, { error: '数据库请求体过大' })
          return
        }
        const dbRes = await handlePersistenceApi(toWebRequest(request, url, body), persistence, {
          autoHydrate: env.AGENTIC_DB_AUTO_HYDRATE !== '0',
        })
        await writeWebResponse(dbRes, response)
        return
      }

      if (url.pathname === '/api/image') {
        const source = url.searchParams.get('url')
        if (source === null || source === '') {
          sendJson(response, 400, { error: '缺少 url' })
          return
        }
        await writeWebResponse(await handleImageProxy(source), response)
        return
      }

      if (url.pathname.startsWith('/api/generated/')) {
        let fileName: string
        try {
          fileName = decodeURIComponent(url.pathname.slice('/api/generated/'.length))
        } catch {
          sendJson(response, 400, { error: '非法资产路径' })
          return
        }
        const asset = await openGeneratedAsset(fileName)
        if (asset === null) {
          sendJson(response, 404, { error: 'not found' })
          return
        }
        response.statusCode = 200
        response.setHeader('content-type', asset.contentType)
        response.setHeader('cache-control', 'public, max-age=3600')
        response.setHeader('x-content-type-options', 'nosniff')
        if (method === 'HEAD') {
          response.end()
          return
        }
        asset.stream.on('error', () => {
          if (!response.headersSent) {
            sendJson(response, 500, { error: '读取生成资产失败' })
          } else {
            response.destroy()
          }
        })
        asset.stream.pipe(response)
        return
      }

      if (url.pathname === '/api/image-gen') {
        const body = await readOptionalBody(request)
        const genRes = await handleImageGeneration(toWebRequest(request, url, body), imageGenOpts)
        await writeWebResponse(genRes, response)
        return
      }

      if (url.pathname === '/api/environment-image') {
        const body = await readOptionalBody(request)
        const envRes = await handleEnvironmentImage(toWebRequest(request, url, body))
        await writeWebResponse(envRes, response)
        return
      }

      if (url.pathname === '/api/settings/providers') {
        const body = await readOptionalBody(request)
        if (body !== undefined && body.byteLength > 32 * 1024) {
          sendJson(response, 413, { error: '配置请求体过大' })
          return
        }
        const settingsRes = await handleProviderSettings(
          toWebRequest(request, url, body),
          providerConfig,
          { remoteAddress: request.socket?.remoteAddress, headers: request.headers },
        )
        await writeWebResponse(settingsRes, response)
        return
      }

      if (url.pathname === '/api/settings/providers/test') {
        const body = await readOptionalBody(request)
        if (body !== undefined && body.byteLength > 32 * 1024) {
          sendJson(response, 413, { error: '测试请求体过大' })
          return
        }
        const testRes = await handleProviderTest(toWebRequest(request, url, body), providerConfig, {
          remoteAddress: request.socket?.remoteAddress,
          headers: request.headers,
        })
        await writeWebResponse(testRes, response)
        return
      }

      if (url.pathname === '/api/settings/providers/models') {
        const body = await readOptionalBody(request)
        if (body !== undefined && body.byteLength > 32 * 1024) {
          sendJson(response, 413, { error: '请求体过大' })
          return
        }
        const modelsRes = await handleProviderModels(
          toWebRequest(request, url, body),
          providerConfig,
          {
            remoteAddress: request.socket?.remoteAddress,
            headers: request.headers,
          },
        )
        await writeWebResponse(modelsRes, response)
        return
      }

      if (url.pathname === '/api/settings/providers/search-test') {
        const body = await readOptionalBody(request)
        if (body !== undefined && body.byteLength > 32 * 1024) {
          sendJson(response, 413, { error: '请求体过大' })
          return
        }
        const searchTestRes = await handleWebSearchTest(
          toWebRequest(request, url, body),
          providerConfig,
          {
            remoteAddress: request.socket?.remoteAddress,
            headers: request.headers,
          },
        )
        await writeWebResponse(searchTestRes, response)
        return
      }

      if (url.pathname === '/api/vision') {
        const body = await readOptionalBody(request)
        const visionRes = await handleVision(
          toWebRequest(request, url, body),
          providerConfig.getVisionOptions(),
        )
        await writeWebResponse(visionRes, response)
        return
      }

      if (url.pathname === '/api/embeddings') {
        const body = await readOptionalBody(request)
        if (body !== undefined && body.byteLength > 512 * 1024) {
          sendJson(response, 413, { error: '向量请求体过大' })
          return
        }
        const embRes = await handleEmbeddings(
          toWebRequest(request, url, body),
          providerConfig.getEmbeddingsOptions(),
        )
        await writeWebResponse(embRes, response)
        return
      }

      if (url.pathname === '/api/web-search') {
        const body = await readOptionalBody(request)
        if (body !== undefined && body.byteLength > 64 * 1024) {
          sendJson(response, 413, { error: '搜索请求体过大' })
          return
        }
        const webRes = await handleWebSearch(
          toWebRequest(request, url, body),
          providerConfig.getWebSearchOptions(),
        )
        await writeWebResponse(webRes, response)
        return
      }

      if (url.pathname.startsWith('/api/openai/') || url.pathname.startsWith('/api/anthropic/')) {
        const body = await readOptionalBody(request)
        const proxyRes = await handleProviderProxy(toWebRequest(request, url, body), {
          ...providerConfig.getProxyOptions(),
          llmCache: persistence.getLlmCacheRepository(),
          cacheEnabled: () => persistence.isLlmCacheEnabled(),
          onCacheOutcome: (hit) => persistence.recordLlmCacheRequest(hit),
        })
        await writeWebResponse(proxyRes, response, true)
        return
      }

      if (!url.pathname.startsWith('/api/') && staticRoot !== undefined) {
        if (method !== 'GET' && method !== 'HEAD') {
          sendJson(response, 405, { error: 'method not allowed' })
          return
        }
        const lookup = await resolveStaticFile(staticRoot, rawPath)
        if (lookup.kind === 'forbidden') {
          sendJson(response, 403, { error: 'forbidden' })
          return
        }
        if (lookup.kind === 'invalid') {
          sendJson(response, 400, { error: 'invalid request path' })
          return
        }
        if (lookup.kind === 'file') {
          response.statusCode = 200
          response.setHeader('content-type', lookup.contentType)
          if (method === 'HEAD') {
            response.end()
            return
          }
          const stream = createReadStream(lookup.filePath)
          stream.on('error', () => {
            if (!response.headersSent) {
              sendJson(response, 500, { error: '读取静态资源失败' })
            } else {
              response.destroy()
            }
          })
          stream.pipe(response)
          return
        }
      }

      sendJson(response, 404, { error: 'not found' })
    } catch (error) {
      if (!response.headersSent) {
        sendJson(response, 502, {
          error: error instanceof Error ? error.message : String(error),
        })
      } else {
        response.destroy()
      }
    }
  })

  server.on('upgrade', (request, socket, head) => {
    const handled = relay.handleUpgrade(request, socket, head)
    if (!handled) {
      socket.destroy()
    }
  })

  if (ownsPersistence) {
    server.on('close', () => {
      persistence.close()
    })
  }

  return { server, relay, persistence }
}

// 直接通过 node 运行本模块时启动独立监听进程
const isMainModule =
  process.argv[1] !== undefined &&
  resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])

if (isMainModule) {
  const envFile = resolve(process.cwd(), '.env')
  if (existsSync(envFile) && typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(envFile)
  }
  const port = Number(process.env.PORT ?? 8787)
  const host = process.env.HOST ?? '0.0.0.0'
  const defaultDistDir = resolve(process.cwd(), 'dist')
  const staticDirEnv = nonEmpty(process.env.STATIC_DIR?.trim())
  const staticDir =
    staticDirEnv !== undefined
      ? resolve(process.cwd(), staticDirEnv)
      : existsSync(join(defaultDistDir, 'index.html'))
        ? defaultDistDir
        : undefined
  const { server } = createAgenticServer(
    process.env,
    staticDir === undefined ? undefined : { staticDir },
  )
  server.listen(port, host, () => {
    process.stdout.write(`agentic-canvas server listening on http://${host}:${port}\n`)
  })
}
