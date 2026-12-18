import { createServer } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createCanvasStore } from '../../../canvas/store'
import type { CanvasElement } from '../../../shared/element'
import { createBuiltinToolRegistry } from '../../../tools/builtin'
import type { ToolExecutionContext, ToolStorePort } from '../../../tools/registry'
import { createTempIdScope } from '../../../tools/temp-id'
import { handleEmbeddings } from '../../../server/embeddings'
import {
  cosineSimilarity,
  createEmbeddingSession,
  createHttpEmbeddingProvider,
  createHybridElementSearcher,
  createKeywordElementSearcher,
  createSemanticElementSearcher,
  type EmbeddingProvider,
} from '../index'

const CONCEPT_AXES: ReadonlyArray<readonly string[]> = [
  ['限流', '熔断', '并发', '背压', 'rate', 'throttle'],
  ['登录', '鉴权', 'oauth', 'token', '认证'],
  ['画布', '渲染', 'svg', '布局', '海报'],
]

/** 基于概念词簇投影的确定性向量编码器,用于测试跨词面余弦相似度排序与缓存。 */
function encodeConceptVector(text: string): number[] {
  const lower = text.toLowerCase()
  const raw = CONCEPT_AXES.map((terms) =>
    terms.reduce((score, term) => (lower.includes(term) ? score + 1 : score), 0),
  )
  const norm = Math.hypot(...raw)
  if (norm === 0) return [0, 0, 0, 1]
  return [...raw.map((value) => value / norm), 0]
}

function makeElements(): CanvasElement[] {
  return [
    {
      id: 'el-rate-limit',
      type: 'shape',
      shapeKind: 'rectangle',
      position: { x: 40, y: 40 },
      size: { width: 220, height: 80 },
      text: '服务端接口限流保护方案',
      style: {},
    },
    {
      id: 'el-auth',
      type: 'text',
      position: { x: 300, y: 40 },
      size: { width: 200, height: 60 },
      text: 'OAuth 统一登录鉴权中心',
      style: {},
    },
    {
      id: 'el-poster',
      type: 'scene',
      template: 'editorial-poster',
      title: '发布会主视觉海报',
      spec: { template: 'editorial-poster', title: '发布会主视觉海报' },
      position: { x: 40, y: 200 },
      size: { width: 300, height: 400 },
      style: {},
    },
  ]
}

const cleanupServers: Array<() => Promise<void>> = []
afterEach(async () => {
  while (cleanupServers.length > 0) {
    const close = cleanupServers.pop()
    if (close !== undefined) await close()
  }
})

describe('agent/search 可插拔元素检索', () => {
  it('cosineSimilarity 计算同向/正交/零向量并拒绝维度不匹配', () => {
    expect(cosineSimilarity([1, 0], [1, 0])).toBeCloseTo(1, 6)
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0, 6)
    expect(cosineSimilarity([0, 0], [1, 2])).toBe(0)
    expect(() => cosineSimilarity([1, 0], [1, 0, 0])).toThrow(/维度不一致/)
  })

  it('KeywordElementSearcher 支持多元素类型精确匹配', async () => {
    const searcher = createKeywordElementSearcher()
    const res = await searcher.search(makeElements(), { query: '鉴权', limit: 5 })
    expect(res.effectiveProvider).toBe('keyword')
    expect(res.matches.map((item) => item.id)).toEqual(['el-auth'])
  })

  it('SemanticElementSearcher 跨词面召回并复用 LRU 向量缓存', async () => {
    const embeddedBatches: string[][] = []
    const provider: EmbeddingProvider = {
      id: 'concept-test',
      model: 'concept-v1',
      async embed(texts) {
        embeddedBatches.push([...texts])
        return texts.map((text) => encodeConceptVector(text))
      },
    }

    const searcher = createSemanticElementSearcher(provider)
    const elements = makeElements()

    // 查询词「并发熔断」与节点「服务端接口限流保护方案」无共同字面,依赖向量相似度命中
    const first = await searcher.search(elements, { query: 'API 并发熔断策略' })
    expect(first.effectiveProvider).toBe('embedding')
    expect(first.matches[0]?.id).toBe('el-rate-limit')
    expect(embeddedBatches).toHaveLength(1)
    expect(embeddedBatches[0]).toHaveLength(4)

    // 相同元素与查询再次检索直接命中 LRU 缓存,不再触发向量请求
    const second = await searcher.search(elements, { query: 'API 并发熔断策略' })
    expect(second.matches[0]?.id).toBe('el-rate-limit')
    expect(embeddedBatches).toHaveLength(1)

    // 仅变更查询词时只请求新查询词的向量
    await searcher.search(elements, { query: '登录 token' })
    expect(embeddedBatches).toHaveLength(2)
    expect(embeddedBatches[1]).toEqual(['登录 token'])
  })

  it('HybridElementSearcher 融合排序且在 503 无密钥时回退本地检索', async () => {
    const provider: EmbeddingProvider = {
      id: 'concept-test',
      model: 'concept-v1',
      async embed(texts) {
        return texts.map((text) => encodeConceptVector(text))
      },
    }
    const hybrid = createHybridElementSearcher({ embeddingProvider: provider })
    const res = await hybrid.search(makeElements(), { query: '限流 并发', mode: 'hybrid' })
    expect(res.effectiveProvider).toBe('hybrid')
    expect(res.matches[0]?.id).toBe('el-rate-limit')

    // 通过真实本地 HTTP 服务器模拟未配置密钥返回 503
    const server = createServer((req, resHttp) => {
      const chunks: Buffer[] = []
      req.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)))
      req.on('end', async () => {
        const webReq = new Request(`http://127.0.0.1${req.url ?? '/api/embeddings'}`, {
          method: req.method,
          body: Buffer.concat(chunks),
        })
        const out = await handleEmbeddings(webReq, {})
        resHttp.statusCode = out.status
        out.headers.forEach((v, k) => resHttp.setHeader(k, v))
        resHttp.end(Buffer.from(await out.arrayBuffer()))
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
    const addr = server.address()
    if (addr === null || typeof addr === 'string') throw new Error('测试服务器端口无效')
    cleanupServers.push(
      () =>
        new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
    )

    const httpProvider = createHttpEmbeddingProvider({
      endpoint: `http://127.0.0.1:${addr.port}/api/embeddings`,
    })
    const fallbackHybrid = createHybridElementSearcher({ embeddingProvider: httpProvider })
    const degraded = await fallbackHybrid.search(makeElements(), {
      query: '限流方案',
      mode: 'semantic',
    })
    expect(degraded.mode).toBe('semantic')
    expect(degraded.effectiveProvider).toBe('keyword')
    expect(degraded.degradedReason).toContain('EMBEDDING_API_KEY')
    expect(degraded.matches[0]?.id).toBe('el-rate-limit')
  })

  it.each(['semantic', 'hybrid'] as const)(
    '%s 检索遇到持续网关错误时静默回退，下一次恢复向量检索',
    async (mode) => {
      const statuses: number[] = []
      let attempts = 0
      const provider = createHttpEmbeddingProvider({
        fetchImpl: async (_, init) => {
          const response = await handleEmbeddings(
            new Request('http://localhost/api/embeddings', init),
            {
              apiKey: 'test',
              fetchImpl: async (_, upstream) => {
                attempts++
                if (attempts <= 2)
                  return new Response('网关详情', { status: attempts === 1 ? 502 : 503 })
                const { input } = JSON.parse(String(upstream?.body)) as { input: string[] }
                return Response.json({
                  data: input.map((text) => ({ embedding: encodeConceptVector(text) })),
                })
              },
            },
          )
          statuses.push(response.status)
          return response
        },
      })
      const searcher = createHybridElementSearcher({ embeddingProvider: provider })
      const request = { mode, query: '限流方案' }
      const first = await searcher.search(makeElements(), request)
      expect(attempts).toBe(2)
      expect(first.effectiveProvider).toBe('keyword')
      expect(first.degradedReason).toBe('向量服务暂时不可用，已使用本地检索')
      expect(first.matches[0]?.id).toBe('el-rate-limit')
      const second = await searcher.search(makeElements(), request)
      expect(second.effectiveProvider).toBe(mode === 'hybrid' ? 'hybrid' : 'embedding')
      expect(statuses).toEqual([200, 200])
      expect(attempts).toBe(3)
    },
  )

  it('search_elements 工具接入自定义 searcher 并校验 mode 参数', async () => {
    const store = createCanvasStore()
    const elements = makeElements()
    store.applyTransaction({
      id: 'tx-seed',
      origin: 'user',
      actorId: 'user-local',
      episode: 'ep-seed',
      hlc: { physical: Date.now(), counter: 1 },
      operations: elements.map((element) => ({ kind: 'create', element })),
    })
    const port: ToolStorePort = {
      apply: (tx) => store.applyTransaction(tx),
      getDocument: () => store.getDocument(),
    }
    const ctx: ToolExecutionContext = {
      actorId: 'agent-main',
      episode: 'ep-tool',
      store: port,
      tempIds: createTempIdScope(() => 'id'),
    }

    const provider: EmbeddingProvider = {
      id: 'concept-test',
      model: 'concept-v1',
      async embed(texts) {
        return texts.map((text) => encodeConceptVector(text))
      },
    }
    const registry = createBuiltinToolRegistry({
      searcher: createHybridElementSearcher({ embeddingProvider: provider }),
    })

    const semanticRes = await registry.execute(
      {
        callId: 'c1',
        toolName: 'search_elements',
        input: { query: '并发熔断', mode: 'semantic' },
      },
      ctx,
    )
    expect(semanticRes.ok).toBe(true)
    if (semanticRes.ok) {
      expect(semanticRes.transaction).toBeUndefined()
      expect(semanticRes.affectedIds[0]).toBe('el-rate-limit')
      expect((semanticRes.output as { effectiveProvider: string }).effectiveProvider).toBe(
        'embedding',
      )
    }

    const badMode = await registry.execute(
      {
        callId: 'c2',
        toolName: 'search_elements',
        input: { query: '限流', mode: 'unknown-mode' },
      },
      ctx,
    )
    expect(badMode.ok).toBe(false)
    if (!badMode.ok) {
      expect(badMode.code).toBe('invalid_params')
      expect(badMode.path).toBe('/mode')
    }
  })

  it('createHttpEmbeddingProvider 收到 503 未配置后实例内熔断，不再重复发失败请求 (#291)', async () => {
    let calls = 0
    const provider = createHttpEmbeddingProvider({
      endpoint: 'http://127.0.0.1/api/embeddings',
      fetchImpl: async () => {
        calls += 1
        return new Response(JSON.stringify({ error: '未配置 EMBEDDING_API_KEY' }), {
          status: 503,
          headers: { 'content-type': 'application/json' },
        })
      },
    })

    await expect(provider.embed(['限流'])).rejects.toThrow('未配置 EMBEDDING_API_KEY')
    await expect(provider.embed(['支付'])).rejects.toThrow('未配置 EMBEDDING_API_KEY')
    expect(calls).toBe(1)
  })
})

it.each([
  [0, '未配置', 1],
  [404, '不支持', 1],
  [405, '不支持', 1],
  [501, '不支持', 1],
  [500, '暂时不可用', 2],
  [429, '暂时不可用', 2],
  [404, '暂时不可用', 2],
  [-1, '暂时不可用', 2],
] as const)('分类降级 %i %s 并限制失败请求次数', async (status, _message, count) => {
  let calls = 0,
    upstream = 0
  const bodies: unknown[] = []
  const fetchImpl: typeof fetch = async (_, init) => {
    calls++
    const response = await handleEmbeddings(new Request('http://localhost/api/embeddings', init), {
      apiKey: status === 0 ? '' : 'test',
      fetchImpl: async () => {
        upstream++
        if (status <= 0) throw new TypeError('private-detail')
        return Response.json(
          {
            error: {
              message: 'private-detail',
              code: count === 2 ? 'model_not_found' : 'unsupported',
            },
          },
          { status },
        )
      },
    })
    bodies.push(await response.clone().json())
    return response
  }
  const searcher = createHybridElementSearcher({
    embeddingProvider: createHttpEmbeddingProvider({ fetchImpl }),
  })
  for (let i = 0; i < 2; i++) {
    const result = await searcher.search(makeElements(), { mode: 'hybrid', query: '限流方案' })
    expect(result.effectiveProvider).toBe('keyword')
    expect(result.degradedReason).toBe(
      (status === 0
        ? '未配置 EMBEDDING_API_KEY'
        : count === 1
          ? '服务商不支持向量接口'
          : '向量服务暂时不可用') + '，已使用本地检索',
    )
    expect(result.matches[0]?.id).toBe('el-rate-limit')
  }
  expect(calls).toBe(count)
  expect(upstream).toBe(status === 0 ? 0 : count)
  expect(bodies).toEqual(
    Array(count).fill({
      fallback: 'keyword',
      reason: status === 0 ? 'unconfigured' : count === 1 ? 'unsupported' : 'temporary',
      ...(status > 0 ? { upstreamStatus: status } : {}),
    }),
  )
  const fresh = createHttpEmbeddingProvider({
    fetchImpl: async (_, init) =>
      handleEmbeddings(new Request('http://localhost/api/embeddings', init), {
        apiKey: 'new',
        fetchImpl: async () => Response.json({ data: [{ embedding: [1, 0] }] }),
      }),
  })
  await expect(fresh.embed(['新配置'])).resolves.toEqual([[1, 0]])
})

it.each([
  [500, 'error'],
  [404, '<html>not found</html>'],
  [404, ''],
  [404, '{"error":{}}'],
] as const)('临时 %i %s 后同一实例可恢复', async (status, body) => {
  let count = 0
  const provider = createHttpEmbeddingProvider({
    fetchImpl: async (_, init) =>
      handleEmbeddings(new Request('http://localhost/api/embeddings', init), {
        apiKey: 'test',
        fetchImpl: async (_, opts) => {
          if (++count === 1) return new Response(body, { status })
          const { input } = JSON.parse(String(opts?.body)) as { input: string[] }
          return Response.json({
            data: input.map((text) => ({ embedding: encodeConceptVector(text) })),
          })
        },
      }),
  })
  const searcher = createHybridElementSearcher({ embeddingProvider: provider })
  const run = () => searcher.search(makeElements(), { mode: 'hybrid', query: '限流方案' })
  expect(await run()).toMatchObject({
    effectiveProvider: 'keyword',
    degradedReason: '向量服务暂时不可用，已使用本地检索',
  })
  const next = await run()
  expect(next.effectiveProvider).toBe('hybrid')
  expect(next.degradedReason).toBeUndefined()
  expect(count).toBe(2)
})

it.each(['hybrid', 'semantic'] as const)(
  '同一 %s 检索实例在退避边界恢复且不再降级',
  async (mode) => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(100)
    const upstream = vi.fn(async (_: unknown, init?: RequestInit) => {
      if (upstream.mock.calls.length <= 2) return new Response('missing', { status: 404 })
      const { input } = JSON.parse(String(init?.body)) as { input: string[] }
      return Response.json({
        data: input.map((text) => ({ embedding: encodeConceptVector(text) })),
      })
    })
    try {
      const embeddingProvider = createHttpEmbeddingProvider({
        fetchImpl: async (_, init) =>
          handleEmbeddings(new Request('http://localhost/api/embeddings', init), {
            apiKey: 'test',
            fetchImpl: upstream,
          }),
      })
      const searcher = createHybridElementSearcher({ embeddingProvider })
      const run = (query = '限流方案') => searcher.search(makeElements(), { mode, query })
      for (const [at, calls] of [
        [100, 1],
        [200, 2],
        [60199, 2],
      ] as const) {
        now.mockReturnValue(at)
        const result = await run()
        expect(result.effectiveProvider).toBe('keyword')
        expect(result.degradedReason).toContain('暂时不可用')
        expect(upstream).toHaveBeenCalledTimes(calls)
      }
      for (const [at, query, calls] of [
        [60200, '限流方案', 3],
        [60201, '并发控制', 4],
      ] as const) {
        now.mockReturnValue(at)
        const result = await run(query)
        expect(result.effectiveProvider).toBe(mode === 'hybrid' ? 'hybrid' : 'embedding')
        expect(result.degradedReason).toBeUndefined()
        expect(result.matches.length).toBeGreaterThan(0)
        expect(upstream).toHaveBeenCalledTimes(calls)
      }
    } finally {
      now.mockRestore()
    }
  },
)

it('连续两次裸 404 后抑制第三次请求，退避期间可取消，到期探测恢复', async () => {
  const now = vi.spyOn(Date, 'now').mockReturnValue(100)
  const info = vi.spyOn(console, 'info').mockImplementation(() => {})
  try {
    let calls = 0
    const provider = createHttpEmbeddingProvider({
      fetchImpl: async (_, init) =>
        handleEmbeddings(new Request('http://localhost/api/embeddings', init), {
          apiKey: 'test',
          fetchImpl: async () =>
            ++calls <= 2
              ? new Response('private upstream', { status: 404 })
              : Response.json({ data: [{ embedding: [1, 0] }] }),
        }),
    })
    for (let i = 0; i < 3; i++) {
      if (i === 2) now.mockReturnValue(3100)
      await expect(provider.embed(['private prompt'])).rejects.toThrow('暂时不可用')
    }
    expect(calls).toBe(2)
    expect(info.mock.calls).toEqual(
      [0, 60000, 57000].map((backoffMs, i) => [
        '[embeddings]',
        { reason: 'temporary', upstreamStatus: 404, backoffMs, skipped: i === 2 },
      ]),
    )
    await expect(provider.embed(['取消'], AbortSignal.abort())).rejects.toMatchObject({
      name: 'AbortError',
    })
    now.mockReturnValue(60100)
    await expect(provider.embed(['恢复'])).resolves.toEqual([[1, 0]])
    expect(calls).toBe(3)
  } finally {
    now.mockRestore()
    info.mockRestore()
  }
})

it.each(['unsupported', 'unconfigured'])(
  '重建实例后沿用 %s，另一个端点、向量模型、配置或会话独立',
  async (reason) => {
    const session = createEmbeddingSession()
    const fetchImpl = vi.fn(async () => Response.json({ fallback: 'keyword', reason }))
    const params = { session, scope: 'a', fetchImpl }
    const run = (overrides: Partial<typeof params> & { model?: string; endpoint?: string } = {}) =>
      createHttpEmbeddingProvider({ ...params, ...overrides }).embed(['敏感查询'])
    await expect(run()).rejects.toThrow('本地检索')
    await expect(run()).rejects.toThrow('本地检索')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    for (const config of [
      { scope: 'b' },
      { model: 'other' },
      { endpoint: '/custom' },
      { session: createEmbeddingSession() },
    ]) {
      await expect(run(config)).rejects.toThrow('本地检索')
    }
    await expect(run()).rejects.toThrow('本地检索')
    expect(fetchImpl).toHaveBeenCalledTimes(5)
  },
)

it('不同实例累计连续 404，取消不消耗探测，恢复后重新计算连续次数', async () => {
  const now = vi.spyOn(Date, 'now').mockReturnValue(200)
  try {
    const session = createEmbeddingSession()
    let calls = 0
    const fetchImpl = async () =>
      ++calls === 3
        ? Response.json({ embeddings: [[1, 0]] })
        : Response.json({ fallback: 'keyword', reason: 'temporary', upstreamStatus: 404 })
    const run = (signal?: AbortSignal) =>
      createHttpEmbeddingProvider({ session, fetchImpl }).embed(['内容'], signal)
    await expect(run()).rejects.toThrow('暂时不可用')
    await expect(run(AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' })
    await expect(run()).rejects.toThrow('暂时不可用')
    now.mockReturnValue(60199)
    await expect(run()).rejects.toThrow('暂时不可用')
    expect(calls).toBe(2)
    now.mockReturnValue(60200)
    await expect(run()).resolves.toEqual([[1, 0]])
    await expect(run()).rejects.toThrow('暂时不可用')
    await expect(run()).rejects.toThrow('暂时不可用')
    expect(calls).toBe(5)
  } finally {
    now.mockRestore()
  }
})
