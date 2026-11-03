import { URL, fileURLToPath } from 'node:url'
import type { IncomingMessage, ServerResponse } from 'node:http'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin, type PreviewServer, type ViteDevServer } from 'vite'
import { handleProviderProxy, type ProviderProxyOptions } from './src/server/provider-proxy'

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

function proxyOptions(): ProviderProxyOptions {
  return {
    ...(process.env.OPENAI_API_KEY === undefined ? {} : { openaiKey: process.env.OPENAI_API_KEY }),
    ...(process.env.ANTHROPIC_API_KEY === undefined
      ? {}
      : { anthropicKey: process.env.ANTHROPIC_API_KEY }),
    ...(process.env.OPENAI_BASE_URL === undefined
      ? {}
      : { openaiBaseURL: process.env.OPENAI_BASE_URL }),
    ...(process.env.ANTHROPIC_BASE_URL === undefined
      ? {}
      : { anthropicBaseURL: process.env.ANTHROPIC_BASE_URL }),
  }
}

async function providerProxyMiddleware(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const stripped = request.url ?? ''
  if (!stripped.startsWith('/openai/') && !stripped.startsWith('/anthropic/')) {
    response.statusCode = 404
    response.end('not found')
    return
  }

  try {
    const url = new URL(`/api${stripped}`, `http://${request.headers.host ?? 'localhost'}`)
    const body = await readRequestBody(request)
    const webRequest = new Request(url, {
      method: request.method ?? 'POST',
      headers: toHeaders(request),
      body: body === undefined ? undefined : new Blob([body]),
    })
    const proxyResponse = await handleProviderProxy(webRequest, proxyOptions())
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

function providerProxyPlugin(): Plugin {
  return {
    name: 'provider-proxy',
    configureServer(server: ViteDevServer) {
      server.middlewares.use('/api', providerProxyMiddleware)
    },
    configurePreviewServer(server: PreviewServer) {
      server.middlewares.use('/api', providerProxyMiddleware)
    },
  }
}

export default defineConfig({
  plugins: [react(), providerProxyPlugin()],
  resolve: { alias: aliases },
})
