import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import { handleEmbeddings } from '../embeddings.js'

interface TestServerHandle {
  readonly baseURL: string
  readonly requests: Array<{
    readonly method: string | undefined
    readonly url: string | undefined
    readonly authorization: string | undefined
    readonly body: unknown
  }>
  close(): Promise<void>
}

async function startUpstreamServer(
  handler: (
    req: IncomingMessage,
    rawBody: string,
    res: ServerResponse,
    recordRequest: (parsedBody: unknown) => void,
  ) => void,
): Promise<TestServerHandle> {
  const requests: TestServerHandle['requests'] = []
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)))
    req.on('end', () => {
      const rawBody = Buffer.concat(chunks).toString('utf8')
      handler(req, rawBody, res, (parsedBody) => {
        requests.push({
          method: req.method,
          url: req.url,
          authorization: req.headers.authorization,
          body: parsedBody,
        })
      })
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const address = server.address()
  if (address === null || typeof address === 'string') {
    throw new Error('无法读取测试服务器端口')
  }
  return {
    baseURL: `http://127.0.0.1:${address.port}/v1`,
    requests,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      ),
  }
}

const cleanupServers: TestServerHandle[] = []
afterEach(async () => {
  while (cleanupServers.length > 0) {
    const handle = cleanupServers.pop()
    if (handle !== undefined) await handle.close()
  }
})

describe('handleEmbeddings (/api/embeddings)', () => {
  it('非 POST 方法返回 405, 非法 JSON 或越界入参返回 400', async () => {
    const getRes = await handleEmbeddings(new Request('http://localhost/api/embeddings'))
    expect(getRes.status).toBe(405)

    const badJson = await handleEmbeddings(
      new Request('http://localhost/api/embeddings', { method: 'POST', body: '{bad' }),
    )
    expect(badJson.status).toBe(400)

    const emptyInput = await handleEmbeddings(
      new Request('http://localhost/api/embeddings', {
        method: 'POST',
        body: JSON.stringify({ input: '   ' }),
      }),
    )
    expect(emptyInput.status).toBe(400)

    const tooMany = await handleEmbeddings(
      new Request('http://localhost/api/embeddings', {
        method: 'POST',
        body: JSON.stringify({ input: Array.from({ length: 129 }, (_, idx) => `item-${idx}`) }),
      }),
    )
    expect(tooMany.status).toBe(400)
  })

  it('未配置密钥时返回 503 且不访问上游', async () => {
    const res = await handleEmbeddings(
      new Request('http://localhost/api/embeddings', {
        method: 'POST',
        body: JSON.stringify({ input: '测试文本' }),
      }),
      { baseURL: 'http://127.0.0.1:1/v1' },
    )
    expect(res.status).toBe(503)
    const body = (await res.json()) as { error: string }
    expect(body.error).toContain('EMBEDDING_API_KEY')
  })

  it('转发上游向量服务并按 index 排序返回归一化响应', async () => {
    const upstream = await startUpstreamServer((_req, rawBody, res, record) => {
      const parsed = JSON.parse(rawBody) as { model: string; input: string[] }
      record(parsed)
      res.statusCode = 200
      res.setHeader('content-type', 'application/json')
      res.end(
        JSON.stringify({
          model: parsed.model,
          data: [
            { index: 1, embedding: [0, 1, 0] },
            { index: 0, embedding: [1, 0, 0] },
          ],
        }),
      )
    })
    cleanupServers.push(upstream)

    const res = await handleEmbeddings(
      new Request('http://localhost/api/embeddings', {
        method: 'POST',
        body: JSON.stringify({ input: ['第一条', '第二条'] }),
      }),
      {
        apiKey: 'secret-emb-key',
        baseURL: upstream.baseURL,
        model: 'text-embedding-test',
      },
    )

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      model: 'text-embedding-test',
      embeddings: [
        [1, 0, 0],
        [0, 1, 0],
      ],
    })
    expect(upstream.requests).toHaveLength(1)
    expect(upstream.requests[0]?.url).toBe('/v1/embeddings')
    expect(upstream.requests[0]?.authorization).toBe('Bearer secret-emb-key')
  })

  it.each([502, 503])('上游首次 %i 时复用原请求短暂退避重试，成功后返回向量', async (status) => {
    const upstream = await startUpstreamServer((_req, rawBody, res, record) => {
      record(rawBody)
      if (upstream.requests.length === 1) {
        res.statusCode = status
        res.end('temporary outage')
      } else {
        res.end(JSON.stringify({ data: [{ embedding: [1, 0] }] }))
      }
    })
    cleanupServers.push(upstream)
    const res = await handleEmbeddings(
      new Request('http://localhost/api/embeddings', {
        method: 'POST',
        body: JSON.stringify({ input: '测试' }),
      }),
      { apiKey: 'test', baseURL: upstream.baseURL },
    )
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ embeddings: [[1, 0]] })
    expect(upstream.requests).toHaveLength(2)
    expect(upstream.requests[0]).toEqual(upstream.requests[1])
  })

  it.each([true, false])('连接断开，仅网关重试请求静默降级，已重试 %s', async (retry) => {
    let attempts = 0
    const response = await handleEmbeddings(
      new Request('http://localhost/api/embeddings', {
        method: 'POST',
        body: JSON.stringify({ input: '测试' }),
      }),
      {
        apiKey: 'test',
        fetchImpl: async () => {
          attempts++
          if (retry && attempts === 1) return new Response('', { status: 503 })
          throw new TypeError('fetch failed')
        },
      },
    )
    expect(attempts).toBe(retry ? 2 : 1)
    expect(response.status).toBe(retry ? 200 : 502)
    if (retry) expect(await response.json()).toEqual({ fallback: 'keyword' })
  })

  it('首个网关错误后超时预算耗尽时直接降级', async () => {
    let attempts = 0
    const response = await handleEmbeddings(
      new Request('http://localhost/api/embeddings', {
        method: 'POST',
        body: JSON.stringify({ input: '测试' }),
      }),
      {
        apiKey: 'test',
        timeoutMs: 10,
        fetchImpl: async () => {
          attempts++
          return new Response('', { status: 502 })
        },
      },
    )
    expect(attempts).toBe(1)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ fallback: 'keyword' })
  })

  it('上游返回异常状态码时返回 502', async () => {
    const upstream = await startUpstreamServer((_req, rawBody, res, record) => {
      record(rawBody)
      res.statusCode = 500
      res.end('upstream error')
    })
    cleanupServers.push(upstream)

    const res = await handleEmbeddings(
      new Request('http://localhost/api/embeddings', {
        method: 'POST',
        body: JSON.stringify({ input: 'hello' }),
      }),
      { apiKey: 'secret-emb-key', baseURL: upstream.baseURL },
    )
    expect(res.status).toBe(502)
    expect(upstream.requests).toHaveLength(1)
  })
})
