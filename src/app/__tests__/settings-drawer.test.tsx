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
})

it.each(['焦点元素', 'window'])('从%s 派发 Escape 逐层关闭并归还设置焦点', async (source) => {
  render(<App />)
  const opener = screen.getByRole('button', { name: '设置' })
  opener.focus()
  fireEvent.click(opener)
  const settings = await screen.findByRole('dialog', { name: '设置' })
  fireEvent.click(within(settings).getByTestId('settings-nav-data'))
  const clear = within(settings).getByRole('button', { name: '清空所有画布与对话记录' })
  clear.focus()
  fireEvent.click(clear)
  const confirm = await screen.findByRole('dialog', { name: '清空所有画布？' })
  expect(within(confirm).getByRole('button', { name: '取消' })).toHaveFocus()
  const escape = () =>
    fireEvent.keyDown(source === 'window' ? window : document.activeElement!, { key: 'Escape' })
  escape()
  await waitFor(() => expect(confirm).not.toBeInTheDocument())
  expect(settings).toBeInTheDocument()
  expect(clear).toHaveFocus()
  escape()
  await waitFor(() => expect(settings).not.toBeInTheDocument())
  expect(opener).toHaveFocus()
})
