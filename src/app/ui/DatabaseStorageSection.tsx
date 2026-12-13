/**
 * 「设置 → 存储」子页的 SQLite 数据库持久化与模型推理响应缓存可视化管理面板。
 *
 * 设计约束：
 * - 完整复用现有 `.provider-config-card` 与 `--ac-*` 主题变量，兼容全部 8 套浅色/深色主题；
 * - 离线或无服务端环境（如纯前端单测）自动降级为本地存储提示，不抛错、不阻塞交互；
 * - 严格遵守用户界面文案规范，不展示任何内部元素 ID、会话 UUID 或主题编号。
 */

import { useCallback, useEffect, useState } from 'react'
import {
  clearRemoteLlmCache,
  fetchDatabaseHealth,
  purgeRemoteExpiredLlmCache,
  updateRemoteLlmCacheConfig,
  type RemoteDatabaseCacheSummary,
  type RemoteDatabaseHealthSummary,
} from '../remotePersistence'

export interface DatabaseStorageSectionProps {
  readonly onSyncSessionsNow?: () => Promise<boolean>
}

function formatByteSize(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) {
    return '内存模式'
  }
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function formatSyncTime(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return '刚刚'
  try {
    const date = new Date(timestamp)
    return date.toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    })
  } catch {
    return '已同步'
  }
}

export function DatabaseStorageSection({ onSyncSessionsNow }: DatabaseStorageSectionProps) {
  const [health, setHealth] = useState<RemoteDatabaseHealthSummary | null>(null)
  const [loading, setLoading] = useState(true)
  const [syncing, setSyncing] = useState(false)
  const [cacheBusy, setCacheBusy] = useState(false)
  const [dbFeedback, setDbFeedback] = useState<{
    readonly kind: 'ok' | 'error'
    readonly text: string
  } | null>(null)
  const [cacheFeedback, setCacheFeedback] = useState<{
    readonly kind: 'ok' | 'error'
    readonly text: string
  } | null>(null)

  const reloadHealth = useCallback(async () => {
    setLoading(true)
    const next = await fetchDatabaseHealth()
    setHealth(next)
    setLoading(false)
    return next
  }, [])

  useEffect(() => {
    let cancelled = false
    void fetchDatabaseHealth().then((next) => {
      if (cancelled) return
      setHealth(next)
      setLoading(false)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const applyCachePatch = (nextCache: RemoteDatabaseCacheSummary) => {
    setHealth((prev) =>
      prev === null
        ? null
        : {
            ...prev,
            counts: {
              ...prev.counts,
              llmCacheEntries: nextCache.entryCount,
              llmCacheHits: nextCache.totalHits,
            },
            cache: nextCache,
          },
    )
  }

  const handleManualSync = async () => {
    setSyncing(true)
    setDbFeedback(null)
    const synced = onSyncSessionsNow ? await onSyncSessionsNow() : true
    const refreshed = await reloadHealth()
    setSyncing(false)
    if (synced && refreshed !== null) {
      setDbFeedback({ kind: 'ok', text: '当前工作区画布与事务已同步写入 SQLite 数据库' })
    } else {
      setDbFeedback({ kind: 'error', text: '服务端数据库暂不可达，已保存在浏览器本地存储' })
    }
  }

  const handleToggleCache = async (enabled: boolean) => {
    setCacheBusy(true)
    setCacheFeedback(null)
    const updated = await updateRemoteLlmCacheConfig(enabled)
    setCacheBusy(false)
    if (updated !== null) {
      applyCachePatch(updated)
      setCacheFeedback({
        kind: 'ok',
        text: enabled ? '已开启模型响应缓存（免重启即时生效）' : '已关闭模型响应缓存',
      })
    } else {
      setCacheFeedback({ kind: 'error', text: '更新缓存状态失败，请检查本地服务连接' })
    }
  }

  const handlePurgeExpired = async () => {
    setCacheBusy(true)
    setCacheFeedback(null)
    const result = await purgeRemoteExpiredLlmCache()
    setCacheBusy(false)
    if (result !== null) {
      if (result.cache) applyCachePatch(result.cache)
      else await reloadHealth()
      setCacheFeedback({
        kind: 'ok',
        text:
          result.purged > 0 ? `已清理 ${result.purged} 条过期缓存记录` : '当前没有过期的缓存记录',
      })
    } else {
      setCacheFeedback({ kind: 'error', text: '清理过期缓存失败' })
    }
  }

  const handleClearCache = async () => {
    setCacheBusy(true)
    setCacheFeedback(null)
    const result = await clearRemoteLlmCache()
    await reloadHealth()
    setCacheBusy(false)
    if (result !== null) {
      setCacheFeedback({ kind: 'ok', text: `已清空 ${result.cleared} 条模型响应缓存` })
    } else {
      setCacheFeedback({ kind: 'error', text: '清空响应缓存失败' })
    }
  }

  const connected = health !== null
  const engine = health?.engine
  const cache: RemoteDatabaseCacheSummary = health?.cache ?? {
    enabled: false,
    entryCount: health?.counts.llmCacheEntries ?? 0,
    expiredCount: 0,
    maxEntries: 500,
    totalHits: health?.counts.llmCacheHits ?? 0,
    totalMisses: 0,
    hitRate: null,
    totalBytes: 0,
  }
  const sessionSummaries = health?.sessionSummaries ?? []

  const engineMetaText = loading
    ? '正在读取 SQLite 持久化引擎状态…'
    : connected
      ? `SQLite 关系库 · ${(engine?.journalMode ?? 'wal').toUpperCase()} 模式 · 结构版本 v${health.schemaVersion} · ${
          engine?.storageMode === 'memory'
            ? '内存数据库 (:memory:)'
            : (engine?.displayPath ?? '.data/agentic-canvas.db')
        }`
      : '服务端持久化接口未连接 · 当前自动回退至浏览器本地存储'

  return (
    <>
      <section className="settings-section">
        <div className="settings-label">SQLite 数据库持久化</div>
        <div className="provider-config-card db-status-card" data-testid="sqlite-status-card">
          <div className="provider-config-head">
            <div className="provider-config-title">
              <strong>画布与对话双写存储引擎</strong>
              <span className="provider-config-source" data-testid="sqlite-engine-meta">
                {engineMetaText}
              </span>
            </div>
            <span
              className={`provider-status-pill ${connected ? 'is-ready' : 'is-muted'}`}
              data-testid="sqlite-status-pill"
            >
              {loading ? '检测中' : connected ? '已连接 · 实时持久化' : '本地离线兜底'}
            </span>
          </div>

          <div className="db-metrics-grid" data-testid="sqlite-metrics-grid">
            <div className="db-metric-tile">
              <span>持久化画布</span>
              <strong data-testid="sqlite-count-sessions">{health?.counts.sessions ?? 0}</strong>
            </div>
            <div className="db-metric-tile">
              <span>归因事务流</span>
              <strong data-testid="sqlite-count-transactions">
                {health?.counts.transactions ?? 0}
              </strong>
            </div>
            <div className="db-metric-tile">
              <span>对话审计事件</span>
              <strong data-testid="sqlite-count-events">{health?.counts.agentEvents ?? 0}</strong>
            </div>
            <div className="db-metric-tile">
              <span>数据库占用</span>
              <strong data-testid="sqlite-storage-size">
                {connected
                  ? engine?.storageMode === 'memory'
                    ? formatByteSize((engine.pageCount ?? 0) * (engine.pageSizeBytes ?? 4096))
                    : formatByteSize(engine?.fileSizeBytes)
                  : '本地缓存'}
              </strong>
            </div>
          </div>

          {sessionSummaries.length > 0 && (
            <div className="db-session-list" data-testid="sqlite-session-list">
              <div className="db-session-list-head">已落库画布明细（按活跃态与更新时间排序）</div>
              {sessionSummaries.slice(0, 6).map((item, idx) => (
                <div key={`db-session-row-${idx}`} className="db-session-row">
                  <div className="db-session-title">
                    {item.isActive && (
                      <span className="provider-configured-dot" aria-hidden="true" />
                    )}
                    <strong>{item.title || '未命名画布'}</strong>
                    {item.isActive && <span className="db-session-active-tag">当前</span>}
                  </div>
                  <div className="db-session-stats">
                    <span>
                      {item.elementCount} 元素 · {item.transactionCount} 事务 ·{' '}
                      {item.agentEventCount} 事件
                    </span>
                    <span className="db-session-time">{formatSyncTime(item.updatedAt)}</span>
                  </div>
                </div>
              ))}
            </div>
          )}

          {dbFeedback !== null && (
            <div
              className={`provider-feedback ${dbFeedback.kind === 'ok' ? 'is-ok' : 'is-error'}`}
              role="status"
              data-testid="sqlite-sync-feedback"
            >
              {dbFeedback.text}
            </div>
          )}

          <div className="provider-actions-row">
            <button
              type="button"
              className="provider-btn-secondary"
              data-testid="sqlite-refresh-btn"
              disabled={loading || syncing}
              onClick={() => {
                setDbFeedback(null)
                void reloadHealth()
              }}
            >
              刷新统计
            </button>
            {onSyncSessionsNow !== undefined && (
              <button
                type="button"
                className="provider-btn-secondary"
                data-testid="sqlite-sync-now-btn"
                disabled={loading || syncing}
                onClick={() => void handleManualSync()}
              >
                {syncing ? '正在同步…' : '立即同步当前工作区'}
              </button>
            )}
          </div>
        </div>
      </section>

      <section className="settings-section">
        <div className="settings-label">模型响应缓存</div>
        <div className="provider-config-card db-cache-card" data-testid="llm-cache-card">
          <div className="provider-config-head">
            <div className="provider-config-title">
              <strong>SQLite 大模型流式响应缓存</strong>
              <span className="provider-config-source">
                对相同模型与画布上下文请求直接分帧回放完整响应，降低推理延迟与重复调用消耗
              </span>
            </div>
            <div className="websearch-head-actions">
              <span
                className={`provider-status-pill ${cache.enabled ? 'is-ready' : 'is-muted'}`}
                data-testid="llm-cache-status-pill"
              >
                {cache.enabled ? '已启用' : '已关闭'}
              </span>
              <input
                type="checkbox"
                className="settings-switch"
                aria-label="启用模型响应缓存"
                data-testid="llm-cache-enabled-switch"
                checked={cache.enabled}
                disabled={!connected || cacheBusy}
                onChange={(event) => void handleToggleCache(event.target.checked)}
              />
            </div>
          </div>

          <div className="db-metrics-grid" data-testid="llm-cache-metrics">
            <div className="db-metric-tile">
              <span>缓存条目</span>
              <strong data-testid="llm-cache-entries">
                {cache.entryCount} / {cache.maxEntries}
              </strong>
            </div>
            <div className="db-metric-tile">
              <span>累计命中</span>
              <strong data-testid="llm-cache-hits">{cache.totalHits} 次</strong>
            </div>
            <div className="db-metric-tile">
              <span>请求命中率</span>
              <strong data-testid="llm-cache-hit-rate">
                {cache.hitRate !== null ? `${(cache.hitRate * 100).toFixed(1)}%` : '暂无请求'}
              </strong>
            </div>
            <div className="db-metric-tile">
              <span>缓存占用</span>
              <strong data-testid="llm-cache-bytes">{formatByteSize(cache.totalBytes)}</strong>
            </div>
          </div>

          {cacheFeedback !== null && (
            <div
              className={`provider-feedback ${cacheFeedback.kind === 'ok' ? 'is-ok' : 'is-error'}`}
              role="status"
              data-testid="llm-cache-feedback"
            >
              {cacheFeedback.text}
            </div>
          )}

          <div className="provider-actions-row">
            <button
              type="button"
              className="provider-btn-secondary"
              data-testid="llm-cache-purge-btn"
              disabled={!connected || cacheBusy || cache.entryCount === 0}
              onClick={() => void handlePurgeExpired()}
            >
              清理过期缓存
            </button>
            <button
              type="button"
              className="provider-btn-danger"
              data-testid="llm-cache-clear-btn"
              disabled={
                !connected ||
                cacheBusy ||
                (cache.entryCount === 0 && cache.totalHits === 0 && cache.totalMisses === 0)
              }
              onClick={() => void handleClearCache()}
            >
              清空响应缓存
            </button>
          </div>
        </div>
      </section>
    </>
  )
}
