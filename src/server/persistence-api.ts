/**
 * SQLite 持久化 HTTP API 面向对象控制器（与 `createAgenticServer` 及 Vite 中间件共用）。
 */

import { PersistenceService, PersistenceValidationError } from './db/persistence-service.js'

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  })
}

async function readJsonBody(request: Request): Promise<unknown> {
  const text = await request.text()
  if (text.trim() === '') {
    throw new PersistenceValidationError('请求体不能为空')
  }
  try {
    return JSON.parse(text) as unknown
  } catch {
    throw new PersistenceValidationError('请求体必须是合法 JSON')
  }
}

function decodeSegment(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    throw new PersistenceValidationError('路径参数编码非法')
  }
}

export interface PersistenceApiOptions {
  /** 是否允许前端空本地存储时自动从服务端合并恢复会话（默认 true；E2E 并发隔离可设为 false） */
  readonly autoHydrate?: boolean
}

/**
 * 持久化 HTTP 路由控制器：封装 `/api/db/*` 请求校验、会话/事件 CRUD 与缓存维护操作。
 */
export class PersistenceApiController {
  private readonly service: PersistenceService
  private readonly autoHydrate: boolean

  constructor(service: PersistenceService, options?: PersistenceApiOptions) {
    this.service = service
    this.autoHydrate = options?.autoHydrate ?? true
  }

  public async handle(request: Request): Promise<Response> {
    const url = new URL(request.url)
    const pathname = url.pathname
    const method = request.method.toUpperCase()

    try {
      if (pathname === '/api/db/health') {
        return this.handleHealth(method)
      }

      if (pathname === '/api/db/sessions') {
        return await this.handleSessions(request, method)
      }

      if (pathname.startsWith('/api/db/sessions/')) {
        return await this.handleSessionById(request, url, method, pathname)
      }

      if (pathname.startsWith('/api/db/agent-sessions/')) {
        return await this.handleAgentSessionEvents(request, method, pathname)
      }

      if (pathname === '/api/db/cache' || pathname.startsWith('/api/db/cache/')) {
        return await this.handleCache(request, pathname, method)
      }

      return jsonResponse(404, { error: 'not found' })
    } catch (error) {
      if (error instanceof PersistenceValidationError) {
        return jsonResponse(400, { error: error.message })
      }
      return jsonResponse(500, {
        error: error instanceof Error ? error.message : '数据库操作失败',
      })
    }
  }

  private handleHealth(method: string): Response {
    if (method !== 'GET') return jsonResponse(405, { error: 'method not allowed' })
    return jsonResponse(200, this.service.getHealth())
  }

  private async handleSessions(request: Request, method: string): Promise<Response> {
    if (method === 'GET') {
      return jsonResponse(200, {
        ...this.service.loadSessionsState(),
        autoHydrate: this.autoHydrate,
      })
    }
    if (method === 'PUT') {
      const body = await readJsonBody(request)
      return jsonResponse(200, this.service.saveSessionsState(body))
    }
    if (method === 'DELETE') {
      const cleared = this.service.clearAllSessions()
      return jsonResponse(200, { ok: true, cleared })
    }
    return jsonResponse(405, { error: 'method not allowed' })
  }

  private async handleSessionById(
    request: Request,
    url: URL,
    method: string,
    pathname: string,
  ): Promise<Response> {
    const sessionId = decodeSegment(pathname.slice('/api/db/sessions/'.length))
    if (sessionId === '' || sessionId.includes('/')) {
      return jsonResponse(400, { error: '非法的会话 ID 路径' })
    }
    if (method === 'PUT') {
      const body = await readJsonBody(request)
      const isActive =
        url.searchParams.get('active') === '1'
          ? true
          : url.searchParams.get('active') === '0'
            ? false
            : undefined
      return jsonResponse(200, this.service.upsertSession(sessionId, body, isActive))
    }
    if (method === 'DELETE') {
      const deleted = this.service.deleteSession(sessionId)
      if (!deleted) return jsonResponse(404, { error: '会话不存在' })
      return jsonResponse(200, { ok: true, id: sessionId })
    }
    return jsonResponse(405, { error: 'method not allowed' })
  }

  private async handleAgentSessionEvents(
    request: Request,
    method: string,
    pathname: string,
  ): Promise<Response> {
    const canvasId = decodeSegment(pathname.slice('/api/db/agent-sessions/'.length))
    if (canvasId === '' || canvasId.includes('/')) {
      return jsonResponse(400, { error: '非法的 canvasId 路径' })
    }
    if (method === 'GET') {
      return jsonResponse(200, {
        canvasId,
        events: this.service.loadAgentEvents(canvasId),
      })
    }
    if (method === 'PUT') {
      const body = await readJsonBody(request)
      return jsonResponse(200, {
        canvasId,
        events: this.service.saveAgentEvents(canvasId, body),
      })
    }
    if (method === 'DELETE') {
      const removed = this.service.clearAgentEvents(canvasId)
      return jsonResponse(200, { ok: true, canvasId, removed })
    }
    return jsonResponse(405, { error: 'method not allowed' })
  }

  private async handleCache(request: Request, pathname: string, method: string): Promise<Response> {
    if (pathname === '/api/db/cache/stats') {
      if (method !== 'GET') return jsonResponse(405, { error: 'method not allowed' })
      return jsonResponse(200, this.service.getCacheStats())
    }
    if (pathname === '/api/db/cache/config') {
      if (method !== 'PUT') return jsonResponse(405, { error: 'method not allowed' })
      const body = await readJsonBody(request)
      if (
        typeof body !== 'object' ||
        body === null ||
        Array.isArray(body) ||
        typeof (body as { enabled?: unknown }).enabled !== 'boolean'
      ) {
        throw new PersistenceValidationError('enabled 必须是布尔值')
      }
      const cache = this.service.setLlmCacheEnabled((body as { enabled: boolean }).enabled)
      return jsonResponse(200, { ok: true, cache })
    }
    if (pathname === '/api/db/cache/purge') {
      if (method !== 'POST') return jsonResponse(405, { error: 'method not allowed' })
      const purged = this.service.purgeExpiredCache()
      return jsonResponse(200, {
        ok: true,
        purged,
        cache: this.service.getCacheSummary(),
      })
    }
    if (pathname === '/api/db/cache') {
      if (method !== 'DELETE') return jsonResponse(405, { error: 'method not allowed' })
      const cleared = this.service.clearCache()
      return jsonResponse(200, { ok: true, cleared })
    }
    return jsonResponse(404, { error: 'not found' })
  }
}

/**
 * 统一分发 `/api/db/*` 请求（兼容函数入口，委托给 `PersistenceApiController`）。
 */
export async function handlePersistenceApi(
  request: Request,
  service: PersistenceService,
  options?: PersistenceApiOptions,
): Promise<Response> {
  const controller = new PersistenceApiController(service, options)
  return controller.handle(request)
}
