/**
 * 独立设置页测试：
 * 1) 打开后弹出居中独立设置窗口，支持 5 个分类子页切换，遮罩、Escape 与 Ctrl+, 都能开关；
 * 2) 无真实模型服务时不渲染模式切换卡片，给出配置提示；
 * 3) 「模型与供应商」子页展示标准思考强度（不思考 / 低 / 高 / 最高）并持久化；
 * 4) 「外观与主题」子页环境光效开关保存并刷新保持；
 * 5) 「数据与存储」子页清空入口先出二次确认，取消时不删本地数据。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { App } from '../App'
import { SettingsDrawer } from '../ui/SettingsDrawer'
import { WORKBENCH_PREFS_KEY } from '../modelConfigPreference'

const SESSIONS_KEY = 'ac::canvas::sessions::v1'

afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
})

beforeEach(() => {
  window.localStorage.clear()
})

/** 打开设置窗口:左侧导航的「设置」按钮 */
function openSettings(): void {
  fireEvent.click(screen.getByRole('button', { name: '设置' }))
}

describe('独立多子页设置窗口', () => {
  it('打开后出现独立设置 dialog，支持 5 个子页切换，遮罩、Escape 与 Ctrl+, 均可开关', async () => {
    render(<App />)

    expect(screen.queryByRole('dialog', { name: '设置' })).toBeNull()

    openSettings()
    const dialog = await screen.findByRole('dialog', { name: '设置' })
    expect(dialog).toBeTruthy()
    expect(within(dialog).getByTestId('settings-page-models')).toBeTruthy()

    // 依次切换到各子页
    fireEvent.click(within(dialog).getByTestId('settings-nav-appearance'))
    expect(within(dialog).getByTestId('settings-page-appearance')).toBeTruthy()

    fireEvent.click(within(dialog).getByTestId('settings-nav-behavior'))
    expect(within(dialog).getByTestId('settings-page-behavior')).toBeTruthy()

    fireEvent.click(within(dialog).getByTestId('settings-nav-collab'))
    expect(within(dialog).getByTestId('settings-page-collab')).toBeTruthy()

    fireEvent.click(within(dialog).getByTestId('settings-nav-data'))
    expect(within(dialog).getByTestId('settings-page-data')).toBeTruthy()

    // 遮罩关闭
    fireEvent.click(document.querySelector('.settings-scrim') as Element)
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '设置' })).toBeNull())

    // Escape 关闭
    openSettings()
    expect(await screen.findByRole('dialog', { name: '设置' })).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '设置' })).toBeNull())

    // Ctrl+, 快捷键开关
    fireEvent.keyDown(window, { key: ',', ctrlKey: true })
    expect(await screen.findByRole('dialog', { name: '设置' })).toBeTruthy()
    fireEvent.keyDown(window, { key: ',', ctrlKey: true })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '设置' })).toBeNull())
  })

  it('无真实模型服务时不渲染模式选项，给出清晰配置提示与标准四档思考强度', () => {
    const onThinkingEffortChange = vi.fn()
    render(
      <SettingsDrawer
        open
        onClose={() => {}}
        modeOptions={[{ value: 'mock', label: 'Mock（离线演示）' }]}
        activeMode="mock"
        onModeChange={() => {}}
        modeLabel="Mock（离线演示）"
        runtimeLabel="Mock"
        thinkingEffort="none"
        onThinkingEffortChange={onThinkingEffortChange}
        workspaceDark={false}
        onWorkspaceDarkToggle={() => {}}
        onClearAllCanvas={() => {}}
        canvasCount={1}
      />,
    )

    expect(document.querySelectorAll('.settings-mode')).toHaveLength(0)
    expect(document.querySelector('.settings-empty')?.textContent).toContain('尚未配置在线模型')

    const effortRadios = Array.from(
      document.querySelectorAll<HTMLButtonElement>('.settings-effort-card'),
    ).map((btn) => btn.querySelector('strong')?.textContent)
    expect(effortRadios).toEqual(['不思考', '低', '高', '最高'])

    fireEvent.click(screen.getByTestId('settings-effort-max'))
    expect(onThinkingEffortChange).toHaveBeenCalledWith('max')

    const foot = document.querySelector('.settings-foot')?.textContent ?? ''
    expect(foot).toContain('Mock')
    expect(foot).not.toContain('默认模型')
  })

  it('在模型子页切换思考强度为最高并写入本地偏好', async () => {
    render(<App />)
    openSettings()
    const dialog = await screen.findByRole('dialog', { name: '设置' })

    fireEvent.click(within(dialog).getByTestId('settings-effort-max'))
    await waitFor(() => {
      const saved = JSON.parse(window.localStorage.getItem(WORKBENCH_PREFS_KEY) ?? '{}') as {
        thinkingEffort?: string
      }
      expect(saved.thinkingEffort).toBe('max')
    })
  })

  it('外观与主题子页支持切换主题风格预设并刷新保持', async () => {
    const first = render(<App />)
    openSettings()
    const dialog = await screen.findByRole('dialog', { name: '设置' })
    fireEvent.click(within(dialog).getByTestId('settings-nav-appearance'))

    const targetCard = within(dialog).getByTestId('theme-preset-warm-paper')
    fireEvent.click(targetCard)

    await waitFor(() => {
      expect(document.querySelector('.app-shell')?.getAttribute('data-preset')).toBe('warm-paper')
    })

    first.unmount()
    render(<App />)
    expect(document.querySelector('.app-shell')?.getAttribute('data-preset')).toBe('warm-paper')
  })

  it('数据与存储子页清空入口先出二次确认，取消时不删除本地数据', async () => {
    window.localStorage.setItem(SESSIONS_KEY, JSON.stringify({ sessions: [], activeId: 'x' }))
    render(<App />)
    openSettings()
    const dialog = await screen.findByRole('dialog', { name: '设置' })
    fireEvent.click(within(dialog).getByTestId('settings-nav-data'))

    fireEvent.click(within(dialog).getByRole('button', { name: '清空所有画布与对话记录' }))

    expect(await screen.findByRole('dialog', { name: '清空所有画布？' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '清空所有画布？' })).toBeNull()
    })
    expect(window.localStorage.getItem(SESSIONS_KEY)).not.toBeNull()
  })

  it('存储子页展示 SQLite 数据库持久化统计、会话明细与模型响应缓存热开关', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const method = (init?.method ?? 'GET').toUpperCase()
      if (url.endsWith('/api/db/health')) {
        return new Response(
          JSON.stringify({
            ok: true,
            schemaVersion: 3,
            counts: {
              sessions: 2,
              transactions: 14,
              agentEvents: 9,
              llmCacheEntries: 4,
              llmCacheHits: 6,
            },
            engine: {
              storageMode: 'disk',
              displayPath: '.data/agentic-canvas.db',
              journalMode: 'wal',
              foreignKeys: true,
              pageSizeBytes: 4096,
              pageCount: 16,
              fileSizeBytes: 65536,
            },
            cache: {
              enabled: true,
              entryCount: 4,
              expiredCount: 1,
              maxEntries: 500,
              totalHits: 6,
              totalMisses: 2,
              hitRate: 0.75,
              totalBytes: 4096,
            },
            sessionSummaries: [
              {
                id: 'canvas-secret-uuid-1',
                title: '软件工程架构总览',
                isActive: true,
                elementCount: 12,
                transactionCount: 10,
                agentEventCount: 6,
                updatedAt: 1700000000000,
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      if (url.endsWith('/api/db/cache/config') && method === 'PUT') {
        return new Response(
          JSON.stringify({
            ok: true,
            cache: {
              enabled: false,
              entryCount: 4,
              expiredCount: 1,
              maxEntries: 500,
              totalHits: 6,
              totalMisses: 2,
              hitRate: 0.75,
              totalBytes: 4096,
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      return new Response('{}', { status: 404 })
    })

    const onSyncSessionsNow = vi.fn().mockResolvedValue(true)
    render(
      <SettingsDrawer
        open
        locate="data"
        onClose={() => {}}
        modeOptions={[{ value: 'mock', label: 'Mock（离线演示）' }]}
        activeMode="mock"
        onModeChange={() => {}}
        modeLabel="Mock（离线演示）"
        runtimeLabel="Mock"
        onClearAllCanvas={() => {}}
        canvasCount={2}
        onSyncSessionsNow={onSyncSessionsNow}
      />,
    )

    expect(screen.getByTestId('settings-page-data')).toBeTruthy()
    await waitFor(() => {
      expect(screen.getByTestId('sqlite-status-pill').textContent).toContain('已连接')
    })
    expect(screen.getByTestId('sqlite-count-sessions').textContent).toBe('2')
    expect(screen.getByTestId('sqlite-count-transactions').textContent).toBe('14')
    expect(screen.getByTestId('sqlite-count-events').textContent).toBe('9')
    expect(screen.getByTestId('sqlite-storage-size').textContent).toBe('64.0 KB')
    expect(screen.getByTestId('sqlite-session-list').textContent).toContain('软件工程架构总览')
    // 会话列表严禁外露内部会话 UUID
    expect(screen.getByTestId('sqlite-session-list').textContent).not.toContain(
      'canvas-secret-uuid-1',
    )

    expect(screen.getByTestId('llm-cache-hit-rate').textContent).toBe('75.0%')
    fireEvent.click(screen.getByTestId('llm-cache-enabled-switch'))
    await waitFor(() => {
      expect(screen.getByTestId('llm-cache-status-pill').textContent).toBe('已关闭')
    })

    fireEvent.click(screen.getByTestId('sqlite-sync-now-btn'))
    await waitFor(() => {
      expect(onSyncSessionsNow).toHaveBeenCalledTimes(1)
    })

    fetchSpy.mockRestore()
  })
})
