/**
 * SQLite 持久化 HTTP API 处理器（与 `createAgenticServer` 及 Vite 中间件共用）。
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
 * 统一分发 `/api/db/*` 请求。
 */
export async function handlePersistenceApi(
  request: Request,
  service: PersistenceService,
  options?: PersistenceApiOptions,
): Promise<Response> {
  const url = new URL(request.url)
  const pathname = url.pathname
  const method = request.method.toUpperCase()
  const autoHydrate = options?.autoHydrate ?? true

  try {
    if (pathname === '/api/db/health') {
      if (method !== 'GET') return jsonResponse(405, { error: 'method not allowed' })
      return jsonResponse(200, service.getHealth())
    }

    if (pathname === '/api/db/sessions') {
      if (method === 'GET') {
        if (url.searchParams.get('pruneEmpty') === '1') {
          service.pruneEmptyDraftSessions()
        }
        return jsonResponse(200, {
          ...service.loadSessionsState(),
          autoHydrate,
        })
      }
      if (method === 'PUT') {
        const body = await readJsonBody(request)
        return jsonResponse(200, service.saveSessionsState(body))
      }
      return jsonResponse(405, { error: 'method not allowed' })
    }

    if (pathname.startsWith('/api/db/sessions/')) {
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
        return jsonResponse(200, service.upsertSession(sessionId, body, isActive))
      }
      if (method === 'DELETE') {
        if (url.searchParams.get('ifEmptyDraft') === '1') {
          const deleted = service.deleteEmptyDraftSession(sessionId)
          return jsonResponse(200, { ok: true, id: sessionId, deleted })
        }
        const deleted = service.deleteSession(sessionId)
        if (!deleted) return jsonResponse(404, { error: '会话不存在' })
        return jsonResponse(200, { ok: true, id: sessionId })
      }
      return jsonResponse(405, { error: 'method not allowed' })
    }

    if (pathname.startsWith('/api/db/agent-sessions/')) {
      const canvasId = decodeSegment(pathname.slice('/api/db/agent-sessions/'.length))
      if (canvasId === '' || canvasId.includes('/')) {
        return jsonResponse(400, { error: '非法的 canvasId 路径' })
      }
      if (method === 'GET') {
        return jsonResponse(200, {
          canvasId,
          events: service.loadAgentEvents(canvasId),
        })
      }
      if (method === 'PUT') {
        const body = await readJsonBody(request)
        return jsonResponse(200, {
          canvasId,
          events: service.saveAgentEvents(canvasId, body),
        })
      }
      if (method === 'DELETE') {
        const removed = service.clearAgentEvents(canvasId)
        return jsonResponse(200, { ok: true, canvasId, removed })
      }
      return jsonResponse(405, { error: 'method not allowed' })
    }

    if (pathname === '/api/db/cache/stats') {
      if (method !== 'GET') return jsonResponse(405, { error: 'method not allowed' })
      return jsonResponse(200, service.getCacheStats())
    }

    if (pathname === '/api/db/cache') {
      if (method !== 'DELETE') return jsonResponse(405, { error: 'method not allowed' })
      const cleared = service.clearCache()
      return jsonResponse(200, { ok: true, cleared })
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
