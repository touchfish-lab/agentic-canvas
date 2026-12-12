/**
 * PR-A 集成测试：
 * 1) 落地页与工作台三态主题（浅色 / 深色 / 跟随系统）统一、零闪烁与设置抽屉单入口；
 * 2) 统一 `+`（Add Context）菜单、`/` 画布技能选择器与工作台 `@` 提及画布元素闭环；
 * 3) 工作台减噪布局：默认聚焦右侧 AI 协作舱、移除底部重复输入框、右侧面板可一键折叠、JSON 导入画布。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { App } from '../App'
import { createEmptyCanvasDocument } from '../../shared/element'

type MatchMediaListener = (event: MediaQueryListEvent) => void

function mockPrefersColorScheme(initialDark: boolean) {
  let matches = initialDark
  const listeners = new Set<MatchMediaListener>()

  const mql = {
    get matches() {
      return matches
    },
    media: '(prefers-color-scheme: dark)',
    onchange: null,
    addEventListener: (_event: string, listener: MatchMediaListener) => {
      listeners.add(listener)
    },
    removeEventListener: (_event: string, listener: MatchMediaListener) => {
      listeners.delete(listener)
    },
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => true,
  } as unknown as MediaQueryList

  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: vi.fn().mockReturnValue(mql),
  })

  return {
    setDark(nextDark: boolean) {
      matches = nextDark
      const event = { matches: nextDark, media: mql.media } as MediaQueryListEvent
      for (const listener of listeners) {
        listener(event)
      }
    },
  }
}

describe('PR-A 视觉主题统一、工作台减噪与上下文输入闭环', () => {
  beforeEach(() => {
    window.localStorage.clear()
    window.sessionStorage.clear()
    vi.stubEnv('VITE_AGENT_PROVIDER', 'mock')
    vi.stubEnv('VITE_AGENT_MODEL', '')
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  it('工作台使用三态主题（默认跟随系统），设置抽屉仅保留唯一三段主题选择器', async () => {
    const scheme = mockPrefersColorScheme(true)
    const { container } = render(<App />)

    // 系统偏好深色时，工作台即呈深色主题
    const shell = container.querySelector('.app-shell')
    expect(shell?.getAttribute('data-theme')).toBe('dark')

    // 系统切换为浅色时实时跟随
    scheme.setDark(false)
    await waitFor(() => {
      expect(shell?.getAttribute('data-theme')).toBe('light')
    })

    // 打开设置抽屉，应只有唯一三段主题选择器，不再存在重复的深色工作台勾选开关
    const sidebar = screen.getByRole('complementary', { name: '工作区导航' })
    fireEvent.click(within(sidebar).getByRole('button', { name: '设置' }))
    fireEvent.click(screen.getByTestId('settings-nav-appearance'))
    expect(screen.getByTestId('settings-theme-light')).toBeTruthy()
    expect(screen.getByTestId('settings-theme-dark')).toBeTruthy()
    expect(screen.getByTestId('settings-theme-system')).toBeTruthy()
    expect(screen.queryByText('深色工作台')).toBeNull()

    // 手动选定深色后，工作台保持深色
    fireEvent.click(screen.getByTestId('settings-theme-dark'))
    expect(shell?.getAttribute('data-theme')).toBe('dark')

    fireEvent.click(screen.getByRole('button', { name: '关闭设置' }))
    const workspaceShell = container.querySelector('.app-shell')
    expect(workspaceShell?.getAttribute('data-theme')).toBe('dark')
  })

  it('统一指令栏使用 + 添加上下文菜单，并支持 / 选择画布技能', () => {
    mockPrefersColorScheme(false)
    render(<App />)
    const commandBar = screen.getByTestId('command-bar-launcher')

    // 不再存在旧版无实际能力的占位按钮组
    expect(within(commandBar).queryByRole('button', { name: '@ 提及' })).toBeNull()

    fireEvent.click(within(commandBar).getByTestId('composer-add-context-btn'))
    const menu = within(commandBar).getByTestId('context-menu')
    expect(within(menu).getByTestId('ctx-action-image')).toBeTruthy()
    expect(within(menu).getByTestId('ctx-action-skills')).toBeTruthy()
    expect(within(menu).getByTestId('ctx-action-import')).toBeTruthy()

    // 通过菜单进入技能选择并挂载胶囊
    fireEvent.click(within(menu).getByTestId('ctx-action-skills'))
    const skillsPicker = within(commandBar).getByTestId('skills-picker')
    fireEvent.click(within(skillsPicker).getByTestId('skill-option-structured-scene'))
    expect(within(commandBar).getByTestId('active-skill-chip').textContent).toContain(
      '结构化场景生成',
    )

    // 可一键移除技能胶囊
    fireEvent.click(within(commandBar).getByRole('button', { name: '移除技能 结构化场景生成' }))
    expect(within(commandBar).queryByTestId('active-skill-chip')).toBeNull()
  })

  it('工作台抽屉默认收起，支持展开/收起、统一指令栏 @ 提及高亮与 JSON 导入画布', async () => {
    mockPrefersColorScheme(false)
    const { container } = render(<App />)

    // 默认收起抽屉，全应用仅有统一指令栏 1 个 Agent 输入框
    expect(container.querySelector('.canvas-agent-composer')).toBeNull()
    expect(screen.queryByTestId('right-workbench')).toBeNull()

    // 一键展开、收起再展开抽屉
    fireEvent.click(screen.getByTestId('toggle-right-workbench-btn'))
    expect(screen.getByTestId('right-tab-agent').getAttribute('aria-selected')).toBe('true')
    fireEvent.click(screen.getByTestId('toggle-right-workbench-btn'))
    expect(screen.queryByTestId('right-workbench')).toBeNull()
    fireEvent.click(screen.getByTestId('toggle-right-workbench-btn'))
    await screen.findByTestId('right-workbench')

    // 先生成流程图元素以便测试 @ 提及
    fireEvent.click(screen.getByTestId('right-tab-inspector'))
    fireEvent.click(screen.getByTestId('template-flow'))
    await waitFor(() => {
      expect(container.querySelectorAll('[data-element-id]').length).toBeGreaterThanOrEqual(3)
    })

    // 在统一指令栏键入 @ 唤起画布元素选择器，悬停高亮并选中挂载胶囊
    const commandBar = screen.getByTestId('command-bar-docked')
    const input = within(commandBar).getByLabelText('指令输入')
    fireEvent.change(input, { target: { value: '请优化 @' } })

    const picker = await within(commandBar).findByTestId('mention-picker')
    const firstOption = picker.querySelector<HTMLButtonElement>('[data-testid^="mention-option-"]')
    expect(firstOption).not.toBeNull()
    const targetId = firstOption!.getAttribute('data-testid')!.replace('mention-option-', '')

    // 悬停应联动高亮画布对应节点
    fireEvent.mouseEnter(firstOption!)
    expect(
      container.querySelector(`[data-element-id="${targetId}"]`)?.getAttribute('data-highlighted'),
    ).toBe('true')

    // 点击选中后生成可移除提及胶囊，并清理输入末尾的 @ 触发符
    fireEvent.click(firstOption!)
    expect(within(commandBar).getByTestId(`mention-chip-${targetId}`)).toBeTruthy()
    expect((input as HTMLTextAreaElement).value).toBe('请优化')

    // 导入合法 JSON 画布文件应直接载入画布并弹出提示
    const importedDoc = {
      ...createEmptyCanvasDocument(),
      title: '导入架构图',
      elements: {
        'el-import-1': {
          id: 'el-import-1',
          type: 'text',
          position: { x: 120, y: 120 },
          size: { width: 180, height: 48 },
          text: '已导入的节点',
          style: {},
        },
      },
    }
    const jsonFile = new File([JSON.stringify(importedDoc)], 'imported.json', {
      type: 'application/json',
    })
    Object.defineProperty(jsonFile, 'text', {
      value: () => Promise.resolve(JSON.stringify(importedDoc)),
    })

    const importInput = within(commandBar).getByTestId('agent-import-input')
    fireEvent.change(importInput, { target: { files: [jsonFile] } })

    await waitFor(() => {
      expect(container.textContent).toContain('已导入的节点')
    })
    expect(screen.getByRole('heading', { name: '导入架构图' })).toBeTruthy()
    expect(screen.getByText('元素 1')).toBeTruthy()
    expect(screen.getByTestId('app-global-toast').textContent).toContain('已导入画布「导入架构图」')
  })

  it('支持中文紧邻 @ 触发、Escape 关闭内联浮层、Enter 选胶囊不误发，且非法 JSON 通过非阻塞 Toast 报错', async () => {
    mockPrefersColorScheme(false)
    const { container } = render(<App />)
    fireEvent.click(screen.getByTestId('template-flow'))
    await waitFor(() => {
      expect(container.querySelectorAll('[data-element-id]').length).toBeGreaterThanOrEqual(3)
    })

    const commandBar = screen.getByTestId('command-bar-docked')
    const input = within(commandBar).getByLabelText('指令输入') as HTMLTextAreaElement

    // 1. 中文紧邻 @ 触发（无前置空格）
    fireEvent.change(input, { target: { value: '请优化@' } })
    expect(await within(commandBar).findByTestId('mention-picker')).toBeTruthy()

    // 2. 按 Escape 真正关闭内联浮层（不被 inlineTrigger 强制弹回）
    fireEvent.keyDown(input, { key: 'Escape' })
    await waitFor(() => {
      expect(within(commandBar).queryByTestId('mention-picker')).toBeNull()
    })

    // 3. 重新触发并用键盘 ArrowDown + Enter 选中，绝不误将原始 "@..." 提交发送
    fireEvent.change(input, { target: { value: '请优化@流程' } })
    fireEvent.change(input, { target: { value: '请优化@' } })
    expect(await within(commandBar).findByTestId('mention-picker')).toBeTruthy()
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'Enter' })

    expect(within(commandBar).queryByTestId('mention-picker')).toBeNull()
    expect(within(commandBar).queryAllByTestId(/^mention-chip-/).length).toBe(1)
    expect(input.value).toBe('请优化')

    // 4. 非法数组 elements JSON 通过非阻塞 toast 报错而不破坏现有画布
    const badFile = new File([JSON.stringify({ elements: [] })], 'bad.json', {
      type: 'application/json',
    })
    Object.defineProperty(badFile, 'text', {
      value: () => Promise.resolve(JSON.stringify({ elements: [] })),
    })
    fireEvent.change(within(commandBar).getByTestId('agent-import-input'), {
      target: { files: [badFile] },
    })

    const errToast = await screen.findByTestId('app-global-toast')
    expect(errToast.textContent).toContain('导入画布失败')
    expect(container.querySelectorAll('[data-element-id]').length).toBeGreaterThanOrEqual(3)
  })

  it('浮层键盘路径：/scene 回车挂载技能不误发原文，@ 浮层支持 ↑/↓/Enter 与 Escape/外部点击关闭，且 ARIA 层级正确', async () => {
    mockPrefersColorScheme(false)
    const { container } = render(<App />)
    fireEvent.click(screen.getByTestId('template-flow'))
    await waitFor(() => {
      expect(container.querySelectorAll('[data-element-id]').length).toBeGreaterThanOrEqual(3)
    })

    const commandBar = screen.getByTestId('command-bar-docked')
    const input = within(commandBar).getByLabelText('指令输入') as HTMLTextAreaElement

    // 1. 键入 /scene 弹出技能列表后按 Enter：应挂载胶囊并清空触发词，绝不把字面 "/scene" 当 prompt 发出
    fireEvent.change(input, { target: { value: '/scene' } })
    const skillsPicker = await within(commandBar).findByTestId('skills-picker')
    const skillListbox = within(skillsPicker).getByRole('listbox')
    expect(within(skillListbox).getAllByRole('option').length).toBeGreaterThanOrEqual(1)

    fireEvent.keyDown(input, { key: 'Enter' })
    expect(within(commandBar).queryByTestId('skills-picker')).toBeNull()
    expect(within(commandBar).getByTestId('active-skill-chip').textContent).toContain(
      '结构化场景生成',
    )
    expect(input.value).toBe('')
    expect(commandBar.textContent).not.toContain('/scene')

    // 再次打开技能列表，已挂载的技能应正确标记 aria-selected="true"
    fireEvent.change(input, { target: { value: '/scene' } })
    const reopenedSkills = await within(commandBar).findByTestId('skills-picker')
    expect(
      within(reopenedSkills)
        .getByTestId('skill-option-structured-scene')
        .getAttribute('aria-selected'),
    ).toBe('true')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(within(commandBar).queryByTestId('skills-picker')).toBeNull()

    // 2. 键入 @ 唤起提及浮层，文档级 Escape 与外部点击均可关闭而不复活
    fireEvent.change(input, { target: { value: '请优化 @' } })
    expect(await within(commandBar).findByTestId('mention-picker')).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(within(commandBar).queryByTestId('mention-picker')).toBeNull()
    expect(input.value).toBe('请优化 @')

    // 编辑文字重新触发，外部点击关闭
    fireEvent.change(input, { target: { value: '请优化@' } })
    expect(await within(commandBar).findByTestId('mention-picker')).toBeTruthy()
    fireEvent.mouseDown(document.body)
    expect(within(commandBar).queryByTestId('mention-picker')).toBeNull()

    // 3. 重新触发后用 ArrowDown + Enter 选中提及胶囊，不把原始 "@..." 发给 Agent
    fireEvent.change(input, { target: { value: '请优化 @' } })
    const mentionPicker = await within(commandBar).findByTestId('mention-picker')
    const mentionListbox = within(mentionPicker).getByRole('listbox')
    expect(within(mentionListbox).getAllByRole('option').length).toBeGreaterThanOrEqual(2)
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'Enter' })

    expect(within(commandBar).queryByTestId('mention-picker')).toBeNull()
    expect(within(commandBar).queryAllByTestId(/^mention-chip-/).length).toBe(1)
    expect(input.value).toBe('请优化')
  })
})
