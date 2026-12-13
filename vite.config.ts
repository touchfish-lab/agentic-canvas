import { URL, fileURLToPath } from 'node:url'
import type { IncomingMessage, ServerResponse } from 'node:http'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig, loadEnv, type Plugin, type PreviewServer, type ViteDevServer } from 'vite'
import { handleProviderProxy } from './src/server/provider-proxy'
import {
  createProviderConfigStore,
  handleProviderModels,
  handleProviderSettings,
  handleProviderTest,
  handleWebSearchTest,
  type ProviderConfigStore,
} from './src/server/provider-config'
import { handleWebSearch } from './src/server/web-search'
import { createCollabRelayServer } from './src/server/collab-relay'
import { handleImageProxy } from './src/server/image-proxy'
import { handleImageGeneration, type ImageGenerationConfig } from './src/server/image-generation'
import { openGeneratedAsset } from './src/server/generated-assets'
import { handleEnvironmentImage } from './src/server/environment-image'
import { handleVision } from './src/server/vision'
import { handleEmbeddings } from './src/server/embeddings'
import { PersistenceService } from './src/server/db/persistence-service'
import { handlePersistenceApi } from './src/server/persistence-api'

// 路径别名与 tsconfig.json 的 paths 保持一致
const aliases = {
  '@shared': fileURLToPath(new URL('./src/shared', import.meta.url)),
  '@canvas': fileURLToPath(new URL('./src/canvas', import.meta.url)),
  '@agent': fileURLToPath(new URL('./src/agent', import.meta.url)),
  '@tools': fileURLToPath(new URL('./src/tools', import.meta.url)),
  '@app': fileURLToPath(new URL('./src/app', import.meta.url)),
  '@components': fileURLToPath(new URL('./src/components', import.meta.url)),
  '@lib': fileURLToPath(new URL('./src/lib', import.meta.url)),
}

async function readRequestBody(request: IncomingMessage): Promise<ArrayBuffer | undefined> {
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(Buffer.from(chunk))
  if (chunks.length === 0) return undefined
  const buffer = Buffer.concat(chunks)
  return buffer.buffer.slice(
    buffer.byteOffset,
    buffer.byteOffset + buffer.byteLength,
  ) as ArrayBuffer
}

function toHeaders(request: IncomingMessage): Headers {
  const headers = new Headers()
  for (const [key, value] of Object.entries(request.headers)) {
    if (typeof value === 'string') headers.set(key, value)
    else if (Array.isArray(value)) headers.set(key, value.join(','))
  }
  return headers
}

function imageGenerationOptions(env: Readonly<Record<string, string>>): ImageGenerationConfig {
  return {
    ...(env.COMFYUI_BASE_URL === undefined || env.COMFYUI_BASE_URL === ''
      ? {}
      : { baseURL: env.COMFYUI_BASE_URL }),
    ...(env.COMFYUI_WORKFLOW_PATH === undefined || env.COMFYUI_WORKFLOW_PATH === ''
      ? {}
      : { workflowPath: env.COMFYUI_WORKFLOW_PATH }),
  }
}

async function providerProxyMiddleware(
  request: IncomingMessage,
  response: ServerResponse,
  env: Readonly<Record<string, string>>,
  providerConfig: ProviderConfigStore,
  persistence: PersistenceService,
): Promise<void> {
  const stripped = request.url ?? ''
  const pathOnly = stripped.split('?')[0] ?? ''
  const isDbRoute = pathOnly === '/db' || pathOnly.startsWith('/db/')
  const isProviderSettings = pathOnly === '/settings/providers'
  const isProviderTest = pathOnly === '/settings/providers/test'
  const isProviderModels = pathOnly === '/settings/providers/models'
  const isWebSearchTest = pathOnly === '/settings/providers/search-test'
  const isWebSearch = stripped.startsWith('/web-search')
  const isEmbeddings = stripped === '/embeddings'
  const isImageProxy = stripped === '/image' || stripped.startsWith('/image?')
  const isImageGeneration = stripped === '/image-gen'
  const isEnvironmentImage = stripped === '/environment-image'
  const isVision = stripped === '/vision'
  const isGeneratedAsset = stripped.startsWith('/generated/')
  if (
    !isDbRoute &&
    !isProviderSettings &&
    !isProviderTest &&
    !isProviderModels &&
    !isWebSearchTest &&
    !isWebSearch &&
    !isEmbeddings &&
    !isImageProxy &&
    !isImageGeneration &&
    !isEnvironmentImage &&
    !isVision &&
    !isGeneratedAsset &&
    !stripped.startsWith('/openai/') &&
    !stripped.startsWith('/anthropic/')
  ) {
    response.statusCode = 404
    response.end('not found')
    return
  }

  try {
    const url = new URL(`/api${stripped}`, `http://${request.headers.host ?? 'localhost'}`)
    const method = (request.method ?? 'GET').toUpperCase()
    const body = method === 'GET' || method === 'HEAD' ? undefined : await readRequestBody(request)
    if (isDbRoute) {
      if (body !== undefined && body.byteLength > 10 * 1024 * 1024) {
        response.statusCode = 413
        response.setHeader('content-type', 'application/json')
        response.end(JSON.stringify({ error: '数据库请求体过大' }))
        return
      }
      const dbResponse = await handlePersistenceApi(
        new Request(url, {
          method,
          headers: toHeaders(request),
          ...(body === undefined ? {} : { body: new Blob([body]) }),
        }),
        persistence,
        { autoHydrate: env.AGENTIC_DB_AUTO_HYDRATE !== '0' },
      )
      response.statusCode = dbResponse.status
      dbResponse.headers.forEach((value, key) => response.setHeader(key, value))
      response.end(Buffer.from(await dbResponse.arrayBuffer()))
      return
    }
    if (isProviderSettings) {
      if (body !== undefined && body.byteLength > 32 * 1024) {
        response.statusCode = 413
        response.setHeader('content-type', 'application/json')
        response.end(JSON.stringify({ error: '配置请求体过大' }))
        return
      }
      const settingsResponse = await handleProviderSettings(
        new Request(url, {
          method,
          headers: toHeaders(request),
          ...(body === undefined ? {} : { body: new Blob([body]) }),
        }),
        providerConfig,
        { remoteAddress: request.socket?.remoteAddress, headers: request.headers },
      )
      response.statusCode = settingsResponse.status
      settingsResponse.headers.forEach((value, key) => response.setHeader(key, value))
      response.end(Buffer.from(await settingsResponse.arrayBuffer()))
      return
    }
    if (isProviderTest) {
      if (body !== undefined && body.byteLength > 32 * 1024) {
        response.statusCode = 413
        response.setHeader('content-type', 'application/json')
        response.end(JSON.stringify({ error: '测试请求体过大' }))
        return
      }
      const testResponse = await handleProviderTest(
        new Request(url, {
          method,
          headers: toHeaders(request),
          ...(body === undefined ? {} : { body: new Blob([body]) }),
        }),
        providerConfig,
        { remoteAddress: request.socket?.remoteAddress, headers: request.headers },
      )
      response.statusCode = testResponse.status
      testResponse.headers.forEach((value, key) => response.setHeader(key, value))
      response.end(Buffer.from(await testResponse.arrayBuffer()))
      return
    }
    if (isProviderModels) {
      if (body !== undefined && body.byteLength > 32 * 1024) {
        response.statusCode = 413
        response.setHeader('content-type', 'application/json')
        response.end(JSON.stringify({ error: '请求体过大' }))
        return
      }
      const modelsResponse = await handleProviderModels(
        new Request(url, {
          method,
          headers: toHeaders(request),
          ...(body === undefined ? {} : { body: new Blob([body]) }),
        }),
        providerConfig,
        { remoteAddress: request.socket?.remoteAddress, headers: request.headers },
      )
      response.statusCode = modelsResponse.status
      modelsResponse.headers.forEach((value, key) => response.setHeader(key, value))
      response.end(Buffer.from(await modelsResponse.arrayBuffer()))
      return
    }
    if (isWebSearchTest) {
      if (body !== undefined && body.byteLength > 32 * 1024) {
        response.statusCode = 413
        response.setHeader('content-type', 'application/json')
        response.end(JSON.stringify({ error: '请求体过大' }))
        return
      }
      const searchTestResponse = await handleWebSearchTest(
        new Request(url, {
          method,
          headers: toHeaders(request),
          ...(body === undefined ? {} : { body: new Blob([body]) }),
        }),
        providerConfig,
        { remoteAddress: request.socket?.remoteAddress, headers: request.headers },
      )
      response.statusCode = searchTestResponse.status
      searchTestResponse.headers.forEach((value, key) => response.setHeader(key, value))
      response.end(Buffer.from(await searchTestResponse.arrayBuffer()))
      return
    }
    if (isEmbeddings) {
      if (body !== undefined && body.byteLength > 512 * 1024) {
        response.statusCode = 413
        response.setHeader('content-type', 'application/json')
        response.end(JSON.stringify({ error: '向量请求体过大' }))
        return
      }
      const embResponse = await handleEmbeddings(
        new Request(url, {
          method: request.method ?? 'POST',
          headers: toHeaders(request),
          body: body === undefined ? undefined : new Blob([body]),
        }),
        providerConfig.getEmbeddingsOptions(),
      )
      response.statusCode = embResponse.status
      embResponse.headers.forEach((value, key) => response.setHeader(key, value))
      response.end(Buffer.from(await embResponse.arrayBuffer()))
      return
    }
    if (isGeneratedAsset) {
      const asset = await openGeneratedAsset(stripped.slice('/generated/'.length))
      if (asset === null) {
        response.statusCode = 404
        response.end('not found')
        return
      }
      response.statusCode = 200
      response.setHeader('content-type', asset.contentType)
      response.setHeader('cache-control', 'public, max-age=3600')
      asset.stream.pipe(response)
      return
    }
    if (isVision) {
      const vision = await handleVision(
        new Request(url, {
          method: request.method ?? 'POST',
          headers: toHeaders(request),
          body: body === undefined ? undefined : new Blob([body]),
        }),
        providerConfig.getVisionOptions(),
      )
      response.statusCode = vision.status
      vision.headers.forEach((value, key) => response.setHeader(key, value))
      response.end(Buffer.from(await vision.arrayBuffer()))
      return
    }
    if (isEnvironmentImage) {
      const environment = await handleEnvironmentImage(
        new Request(url, {
          method: request.method ?? 'POST',
          headers: toHeaders(request),
          body: body === undefined ? undefined : new Blob([body]),
        }),
      )
      response.statusCode = environment.status
      environment.headers.forEach((value, key) => response.setHeader(key, value))
      response.end(Buffer.from(await environment.arrayBuffer()))
      return
    }
    if (isImageGeneration) {
      const generated = await handleImageGeneration(
        new Request(url, {
          method: request.method ?? 'POST',
          headers: toHeaders(request),
          body: body === undefined ? undefined : new Blob([body]),
        }),
        imageGenerationOptions(env),
      )
      response.statusCode = generated.status
      generated.headers.forEach((value, key) => response.setHeader(key, value))
      response.end(Buffer.from(await generated.arrayBuffer()))
      return
    }
    if (isImageProxy) {
      const source = url.searchParams.get('url')
      if (source === null || source === '') {
        response.statusCode = 400
        response.setHeader('content-type', 'application/json')
        response.end(JSON.stringify({ error: '缺少 url' }))
        return
      }
      const imageResponse = await handleImageProxy(source)
      response.statusCode = imageResponse.status
      imageResponse.headers.forEach((value, key) => response.setHeader(key, value))
      response.end(Buffer.from(await imageResponse.arrayBuffer()))
      return
    }
    if (isWebSearch) {
      if (body !== undefined && body.byteLength > 64 * 1024) {
        response.statusCode = 413
        response.setHeader('content-type', 'application/json')
        response.end(JSON.stringify({ error: '搜索请求体过大' }))
        return
      }
      const webResponse = await handleWebSearch(
        new Request(url, {
          method: request.method ?? 'POST',
          headers: toHeaders(request),
          body: body === undefined ? undefined : new Blob([body]),
        }),
        providerConfig.getWebSearchOptions(),
      )
      response.statusCode = webResponse.status
      webResponse.headers.forEach((value, key) => response.setHeader(key, value))
      response.end(Buffer.from(await webResponse.arrayBuffer()))
      return
    }
    const webRequest = new Request(url, {
      method: request.method ?? 'POST',
      headers: toHeaders(request),
      body: body === undefined ? undefined : new Blob([body]),
    })
    const proxyResponse = await handleProviderProxy(webRequest, {
      ...providerConfig.getProxyOptions(),
      llmCache: persistence.getLlmCacheRepository(),
      cacheEnabled: env.ENABLE_LLM_CACHE === '1',
    })
    response.statusCode = proxyResponse.status
    proxyResponse.headers.forEach((value, key) => response.setHeader(key, value))

    if (proxyResponse.body === null) {
      response.end()
      return
    }
    const reader = proxyResponse.body.getReader()
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      response.write(Buffer.from(value))
    }
    response.end()
  } catch (error) {
    if (!response.headersSent) {
      response.statusCode = 502
      response.setHeader('content-type', 'application/json')
      response.end(
        JSON.stringify({
          error: error instanceof Error ? error.message : String(error),
        }),
      )
    } else {
      response.destroy()
    }
  }
}

function providerProxyPlugin(env: Readonly<Record<string, string>>): Plugin {
  const relay = createCollabRelayServer()
  const providerConfig = createProviderConfigStore(env)
  const persistence = new PersistenceService({ env })
  return {
    name: 'provider-proxy',
    configureServer(server: ViteDevServer) {
      server.middlewares.use('/api', (request, response) =>
        providerProxyMiddleware(request, response, env, providerConfig, persistence),
      )
      server.httpServer?.on('upgrade', (request, socket, head) => {
        relay.handleUpgrade(request, socket, head)
      })
      server.httpServer?.on('close', () => {
        persistence.close()
      })
    },
    configurePreviewServer(server: PreviewServer) {
      server.middlewares.use('/api', (request, response) =>
        providerProxyMiddleware(request, response, env, providerConfig, persistence),
      )
      server.httpServer?.on('upgrade', (request, socket, head) => {
        relay.handleUpgrade(request, socket, head)
      })
      server.httpServer?.on('close', () => {
        persistence.close()
      })
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  return {
    plugins: [tailwindcss(), react(), providerProxyPlugin(env)],
    resolve: { alias: aliases },
  }
})
