// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_WORKBENCH_PREFERENCES,
  WORKBENCH_PREFS_KEY,
  loadWorkbenchPreferences,
  saveWorkbenchPreferences,
} from '../../../app/modelConfigPreference'
import { WorkbenchControls } from '../ComposerControls'

describe('显式画布权限模式（Agent 编辑 / Ask 只读）偏好与选择器', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  it('WorkbenchPreferences 持久化 writeMode，并在损坏或未知值时安全回落为 edit', () => {
    expect(loadWorkbenchPreferences().writeMode).toBe('edit')

    saveWorkbenchPreferences({ ...DEFAULT_WORKBENCH_PREFERENCES, writeMode: 'ask' })
    expect(loadWorkbenchPreferences().writeMode).toBe('ask')

    window.localStorage.setItem(WORKBENCH_PREFS_KEY, JSON.stringify({ writeMode: 'corrupted' }))
    expect(loadWorkbenchPreferences().writeMode).toBe('edit')
  })

  it('WorkbenchControls 支持切换 Agent 编辑与 Ask 只读，运行中（disabled）禁止打开切换', () => {
    const onWriteMode = vi.fn()
    const { rerender } = render(
      <WorkbenchControls effort="none" writeMode="edit" onWriteMode={onWriteMode} />,
    )

    const trigger = screen.getByTestId('canvas-write-mode-trigger')
    expect(trigger.textContent).toContain('编辑')
    expect(trigger.getAttribute('data-write-mode')).toBe('edit')
    fireEvent.click(trigger)
    expect(screen.getByTestId('canvas-write-mode-menu')).toBeTruthy()

    fireEvent.click(screen.getByTestId('canvas-write-mode-ask'))
    expect(onWriteMode).toHaveBeenCalledWith('ask')

    rerender(
      <WorkbenchControls effort="none" writeMode="ask" onWriteMode={onWriteMode} disabled={true} />,
    )
    const disabledTrigger = screen.getByTestId('canvas-write-mode-trigger') as HTMLButtonElement
    expect(disabledTrigger.textContent).toContain('只读')
    expect(disabledTrigger.getAttribute('data-write-mode')).toBe('ask')
    expect(disabledTrigger.disabled).toBe(true)
    expect(screen.queryByTestId('canvas-write-mode-menu')).toBeNull()
  })
})
