import { URL, fileURLToPath } from 'node:url'
import type { IncomingMessage, ServerResponse } from 'node:http'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv, type Plugin, type PreviewServer, type ViteDevServer } from 'vite'
import { handleProviderProxy, type ProviderProxyOptions } from './src/server/provider-proxy'
import { handleWebSearch, type WebSearchOptions } from './src/server/web-search'
import { createCollabRelayServer } from './src/server/collab-relay'
import { handleImageProxy } from './src/server/image-proxy'
import { handleImageGeneration, type ImageGenerationConfig } from './src/server/image-generation'
import { openGeneratedAsset } from './src/server/generated-assets'
import { handleEnvironmentImage } from './src/server/environment-image'
import { handleVision, type VisionOptions } from './src/server/vision'
import { handleEmbeddings, type EmbeddingsProxyOptions } from './src/server/embeddings'

// 路径别名与 tsconfig.json 的 paths 保持一致
const aliases = {
  '@shared': fileURLToPath(new URL('./src/shared', import.meta.url)),
  '@canvas': fileURLToPath(new URL('./src/canvas', import.meta.url)),
  '@agent': fileURLToPath(new URL('./src/agent', import.meta.url)),
  '@tools': fileURLToPath(new URL('./src/tools', import.meta.url)),
  '@app': fileURLToPath(new URL('./src/app', import.meta.url)),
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

function proxyOptions(env: Readonly<Record<string, string>>): ProviderProxyOptions {
  return {
    ...(env.OPENAI_API_KEY === undefined || env.OPENAI_API_KEY === ''
      ? {}
      : { openaiKey: env.OPENAI_API_KEY }),
    ...(env.ANTHROPIC_API_KEY === undefined || env.ANTHROPIC_API_KEY === ''
      ? {}
      : { anthropicKey: env.ANTHROPIC_API_KEY }),
    ...(env.OPENAI_BASE_URL === undefined || env.OPENAI_BASE_URL === ''
      ? {}
      : { openaiBaseURL: env.OPENAI_BASE_URL }),
    ...(env.ANTHROPIC_BASE_URL === undefined || env.ANTHROPIC_BASE_URL === ''
      ? {}
      : { anthropicBaseURL: env.ANTHROPIC_BASE_URL }),
  }
}

function webSearchOptions(env: Readonly<Record<string, string>>): WebSearchOptions {
  return {
    ...(env.OPENAI_API_KEY === undefined || env.OPENAI_API_KEY === ''
      ? {}
      : { apiKey: env.OPENAI_API_KEY }),
    ...(env.WEB_SEARCH_BASE_URL === undefined || env.WEB_SEARCH_BASE_URL === ''
      ? {}
      : { baseURL: env.WEB_SEARCH_BASE_URL }),
    ...(env.WEB_SEARCH_MODEL === undefined || env.WEB_SEARCH_MODEL === ''
      ? {}
      : { model: env.WEB_SEARCH_MODEL }),
  }
}

function visionOptions(env: Readonly<Record<string, string>>): VisionOptions {
  return {
    ...(env.VISION_API_KEY === undefined || env.VISION_API_KEY === ''
      ? env.OPENAI_API_KEY === undefined || env.OPENAI_API_KEY === ''
        ? {}
        : { apiKey: env.OPENAI_API_KEY }
      : { apiKey: env.VISION_API_KEY }),
    ...(env.VISION_BASE_URL === undefined || env.VISION_BASE_URL === ''
      ? env.OPENAI_BASE_URL === undefined || env.OPENAI_BASE_URL === ''
        ? {}
        : { baseURL: env.OPENAI_BASE_URL }
      : { baseURL: env.VISION_BASE_URL }),
    ...(env.VISION_MODEL !== undefined && env.VISION_MODEL !== ''
      ? { model: env.VISION_MODEL }
      : env.VITE_AGENT_MODEL !== undefined && env.VITE_AGENT_MODEL !== ''
        ? { model: env.VITE_AGENT_MODEL }
        : {}),
  }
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

function embeddingsOptions(env: Readonly<Record<string, string>>): EmbeddingsProxyOptions {
  const apiKey =
    env.EMBEDDING_API_KEY !== undefined && env.EMBEDDING_API_KEY !== ''
      ? env.EMBEDDING_API_KEY
      : env.OPENAI_API_KEY
  const baseURL =
    env.EMBEDDING_BASE_URL !== undefined && env.EMBEDDING_BASE_URL !== ''
      ? env.EMBEDDING_BASE_URL
      : env.OPENAI_BASE_URL
  return {
    ...(apiKey === undefined || apiKey === '' ? {} : { apiKey }),
    ...(baseURL === undefined || baseURL === '' ? {} : { baseURL }),
    ...(env.EMBEDDING_MODEL === undefined || env.EMBEDDING_MODEL === ''
      ? {}
      : { model: env.EMBEDDING_MODEL }),
  }
}

async function providerProxyMiddleware(
  request: IncomingMessage,
  response: ServerResponse,
  env: Readonly<Record<string, string>>,
): Promise<void> {
  const stripped = request.url ?? ''
  const isWebSearch = stripped.startsWith('/web-search')
  const isEmbeddings = stripped === '/embeddings'
  const isImageProxy = stripped === '/image' || stripped.startsWith('/image?')
  const isImageGeneration = stripped === '/image-gen'
  const isEnvironmentImage = stripped === '/environment-image'
  const isVision = stripped === '/vision'
  const isGeneratedAsset = stripped.startsWith('/generated/')
  if (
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
    const body = await readRequestBody(request)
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
        embeddingsOptions(env),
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
        visionOptions(env),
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
        webSearchOptions(env),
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
    const proxyResponse = await handleProviderProxy(webRequest, proxyOptions(env))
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
    response.statusCode = 502
    response.setHeader('content-type', 'application/json')
    response.end(
      JSON.stringify({
        error: error instanceof Error ? error.message : String(error),
      }),
    )
  }
}

function providerProxyPlugin(env: Readonly<Record<string, string>>): Plugin {
  const relay = createCollabRelayServer()
  return {
    name: 'provider-proxy',
    configureServer(server: ViteDevServer) {
      server.middlewares.use('/api', (request, response) =>
        providerProxyMiddleware(request, response, env),
      )
      server.httpServer?.on('upgrade', (request, socket, head) => {
        relay.handleUpgrade(request, socket, head)
      })
    },
    configurePreviewServer(server: PreviewServer) {
      server.middlewares.use('/api', (request, response) =>
        providerProxyMiddleware(request, response, env),
      )
      server.httpServer?.on('upgrade', (request, socket, head) => {
        relay.handleUpgrade(request, socket, head)
      })
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  return {
    plugins: [react(), providerProxyPlugin(env)],
    resolve: { alias: aliases },
  }
})
