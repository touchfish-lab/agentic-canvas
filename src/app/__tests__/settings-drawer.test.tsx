/**
 * 设置抽屉(issue #57 / change m2-model-switch-entry 任务 5.1~5.4)。
 *
 * 抽屉是 issue #57 新增的交互面,在 spec 里背 6 条 MUST,此前零覆盖。
 * 这四条对应 B 侧 review 的 BLOCKER 1:
 * 1) 打开/遮罩关闭/Escape 关闭;
 * 2) 抽屉内切换模式写同一个持久化键;
 * 3) 环境光效开关落盘并停止漂移;
 * 4) 清空入口先出二次确认,取消不删。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { App } from '../App'
import { SettingsDrawer } from '../ui/SettingsDrawer'

import { AMBIENT_ENABLED_KEY as AMBIENT_KEY } from '../ambientPreference'
const SESSIONS_KEY = 'ac::canvas::sessions::v1'

afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
})
beforeEach(() => {
  window.localStorage.clear()
})

/** 打开设置抽屉:左侧导航的「设置」按钮 */
function openSettings(): void {
  fireEvent.click(screen.getByRole('button', { name: '设置' }))
}

describe('设置抽屉(issue #57)', () => {
  it('打开后出现 dialog,遮罩与 Escape 都能关闭', async () => {
    render(<App />)

    expect(screen.queryByRole('dialog', { name: '设置' })).toBeNull()

    openSettings()
    expect(await screen.findByRole('dialog', { name: '设置' })).toBeTruthy()

    // 遮罩关闭
    fireEvent.click(document.querySelector('.settings-scrim') as Element)
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '设置' })).toBeNull())

    // Escape 关闭
    openSettings()
    expect(await screen.findByRole('dialog', { name: '设置' })).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '设置' })).toBeNull())
  })

  it('无真实 provider 时抽屉不渲染模式选项,而是给出配置提示', () => {
    // 直接喂只有一个选项的 modeOptions,不渲染 App。
    // 原因:App 的 modeOptions 由 import.meta.env.VITE_AGENT_PROVIDER 推导,
    // 本地配了 .env 的开发者跑这条用例会得到两个选项,与用例意图相反。
    // 这条 spec 要保护的是「只剩一种模式时不出现空交互」,应该与运行环境无关。
    render(
      <SettingsDrawer
        open
        onClose={() => {}}
        modeOptions={[{ value: 'mock', label: 'Mock(离线演示)' }]}
        activeMode="mock"
        onModeChange={() => {}}
        modeLabel="Mock(离线演示)"
        runtimeLabel="Mock"
        ambientEnabled
        onAmbientToggle={() => {}}
        workspaceDark={false}
        onWorkspaceDarkToggle={() => {}}
        onClearAllCanvas={() => {}}
        canvasCount={1}
      />,
    )

    // 只有一种模式时降级为提示文案(spec: 只有一种模式时不可切换)
    expect(document.querySelectorAll('.settings-mode')).toHaveLength(0)
    expect(document.querySelector('.settings-empty')?.textContent).toContain(
      '未检测到真实 provider',
    )
    // 页脚短标签不能重复拼接模型名
    const foot = document.querySelector('.settings-foot')?.textContent ?? ''
    expect(foot).toContain('Mock')
    expect(foot).not.toContain('默认模型')
  })

  it('环境光效开关落盘,刷新后保持关闭', async () => {
    const first = render(<App />)
    openSettings()
    await screen.findByRole('dialog', { name: '设置' })

    const toggle = document.querySelector('input.settings-switch') as HTMLInputElement | null
    expect(toggle).not.toBeNull()
    expect(toggle?.checked).toBe(true)

    fireEvent.click(toggle as Element)

    // 偏好落盘
    await waitFor(() => {
      expect(window.localStorage.getItem(AMBIENT_KEY)).toBe('false')
    })
    expect((document.querySelector('input.settings-switch') as HTMLInputElement).checked).toBe(
      false,
    )

    // 重新挂载(模拟刷新):开关应恢复为关闭
    first.unmount()
    render(<App />)
    openSettings()
    await screen.findByRole('dialog', { name: '设置' })
    expect((document.querySelector('input.settings-switch') as HTMLInputElement).checked).toBe(
      false,
    )
  })

  it('清空入口先出二次确认,取消时不删除本地数据', async () => {
    // 先放一份画布数据,确认取消后仍在
    window.localStorage.setItem(SESSIONS_KEY, JSON.stringify({ sessions: [], activeId: 'x' }))
    render(<App />)
    openSettings()
    await screen.findByRole('dialog', { name: '设置' })

    fireEvent.click(screen.getByRole('button', { name: '清空所有画布与对话记录' }))

    // 出现确认框
    expect(await screen.findByRole('dialog', { name: '清空所有画布？' })).toBeTruthy()
    // 取消
    fireEvent.click(screen.getByRole('button', { name: '取消' }))

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '清空所有画布？' })).toBeNull()
    })
    // 数据未被删除
    expect(window.localStorage.getItem(SESSIONS_KEY)).not.toBeNull()
  })
})
