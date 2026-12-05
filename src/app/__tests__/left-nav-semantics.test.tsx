import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { App } from '../App'
import { AI_COLLAB_LABEL } from '../ui/navSemantics'

afterEach(() => {
  cleanup()
})
beforeEach(() => {
  window.localStorage.clear()
})

type NavItemId = 'canvas' | 'agent' | 'history'
const NAV_ITEM_IDS: readonly NavItemId[] = ['canvas', 'agent', 'history']

function navItem(id: NavItemId): HTMLElement {
  return screen.getByTestId(`nav-${id}`)
}

/** 当前高亮（aria-current="page"）的导航项；没有高亮时返回 null，并顺带断言最多只有一项高亮 */
function highlightedNav(): NavItemId | null {
  const highlighted = NAV_ITEM_IDS.filter(
    (id) => navItem(id).getAttribute('aria-current') === 'page',
  )
  expect(highlighted.length).toBeLessThanOrEqual(1)
  return highlighted[0] ?? null
}

function enterWorkspace(): void {
  fireEvent.click(screen.getByRole('button', { name: '从空白画布开始' }))
}

function canvasStage(): HTMLElement {
  const stage = document.querySelector<HTMLElement>('.canvas-stage')
  expect(stage).not.toBeNull()
  return stage as HTMLElement
}

function agentInput(): HTMLElement {
  return within(screen.getByTestId('right-workbench')).getByLabelText('指令输入')
}

describe('左侧主导航：三个导航项各有唯一落点，高亮如实反映当前界面（issue #155）', () => {
  it('首页不高亮任何导航项；刚进入工作区时尚未操作面板，高亮「画布」', () => {
    render(<App />)

    expect(highlightedNav()).toBeNull()

    enterWorkspace()

    expect(screen.getByTestId('right-tab-agent')).toHaveAttribute('aria-selected', 'true')
    expect(highlightedNav()).toBe('canvas')
  })

  it('全新状态下在首页点「执行历史」：直接落到右侧操作日志并高亮「执行历史」', () => {
    render(<App />)

    fireEvent.click(navItem('history'))

    // 没有进入全屏对话视图，而是进入画布同屏视图并展开右侧面板
    expect(document.querySelector('.feed-shell')?.classList.contains('view-hidden')).toBe(true)
    expect(canvasStage()).toBeTruthy()
    expect(screen.getByTestId('right-workbench')).toBeTruthy()
    expect(screen.getByTestId('right-tab-audit')).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByTestId('audit-timeline')).toBeTruthy()
    expect(highlightedNav()).toBe('history')
  })

  it('工作台内依次点击三个导航项：点哪个高亮哪个，落点内容随之出现', async () => {
    render(<App />)
    enterWorkspace()

    // 画布：落点是画布舞台，右侧面板保持同屏
    fireEvent.click(navItem('canvas'))
    expect(highlightedNav()).toBe('canvas')
    expect(canvasStage()).toBeTruthy()
    expect(screen.getByTestId('right-workbench')).toBeTruthy()

    // AI 协作：落点是右侧「AI 协作」标签，输入框获得焦点
    fireEvent.click(navItem('agent'))
    expect(highlightedNav()).toBe('agent')
    expect(screen.getByTestId('right-tab-agent')).toHaveAttribute('aria-selected', 'true')
    await waitFor(() => expect(agentInput()).toHaveFocus())

    // 执行历史：落点是右侧「操作日志」标签，操作日志时间轴直接出现
    fireEvent.click(navItem('history'))
    expect(highlightedNav()).toBe('history')
    expect(screen.getByTestId('right-tab-audit')).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByTestId('audit-timeline')).toBeTruthy()
    expect(screen.queryByTestId('inspector-editor')).toBeNull()
    expect(document.querySelector('.feed-shell')?.classList.contains('view-hidden')).toBe(true)
  })

  it('在画布上操作时高亮「画布」，在右侧三个标签内操作时高亮与所操作的面板一致', () => {
    render(<App />)
    enterWorkspace()
    const stage = canvasStage()

    // 点「AI 协作」后右侧停在该标签；随后在画布上按下指针（选中节点、拖拽等）→ 高亮回到「画布」
    fireEvent.click(navItem('agent'))
    expect(highlightedNav()).toBe('agent')
    fireEvent.pointerDown(stage)
    expect(highlightedNav()).toBe('canvas')
    expect(screen.getByTestId('right-tab-agent')).toHaveAttribute('aria-selected', 'true')

    // 焦点进入右侧「AI 协作」输入框 = 在该面板内操作 → 高亮「AI 协作」
    fireEvent.focusIn(agentInput())
    expect(highlightedNav()).toBe('agent')

    // 切到「属性与结构」并在其中操作：属性面板属于画布 → 高亮「画布」
    fireEvent.click(screen.getByTestId('right-tab-inspector'))
    expect(screen.getByTestId('right-tab-inspector')).toHaveAttribute('aria-selected', 'true')
    expect(highlightedNav()).toBe('canvas')
    fireEvent.focusIn(screen.getByTestId('right-tab-inspector'))
    expect(highlightedNav()).toBe('canvas')

    // 切到「操作日志」并在其中操作 → 高亮「执行历史」
    fireEvent.click(screen.getByTestId('right-tab-audit'))
    expect(highlightedNav()).toBe('history')
    const timeline = screen.getByTestId('audit-timeline')
    fireEvent.pointerDown(timeline)
    expect(highlightedNav()).toBe('history')

    // 点「画布」后右侧仍停在「操作日志」：画布与面板同屏时高亮跟随最近操作的面
    fireEvent.click(navItem('canvas'))
    expect(screen.getByTestId('right-tab-audit')).toHaveAttribute('aria-selected', 'true')
    expect(highlightedNav()).toBe('canvas')
    fireEvent.pointerDown(timeline)
    expect(highlightedNav()).toBe('history')

    // 键盘用户把焦点移进右侧面板内的输入框，同样算在该面板内操作
    fireEvent.click(screen.getByTestId('right-tab-agent'))
    fireEvent.focusIn(agentInput())
    expect(highlightedNav()).toBe('agent')
    fireEvent.focusIn(stage.querySelector('[data-role="canvas-background"]') ?? stage)
    expect(highlightedNav()).toBe('canvas')
  })

  it('右侧面板收起时高亮「画布」，重新展开后回到该面板对应的导航项', () => {
    render(<App />)
    enterWorkspace()

    fireEvent.click(navItem('history'))
    expect(highlightedNav()).toBe('history')

    const toggle = screen.getByTestId('toggle-right-workbench-btn')
    fireEvent.click(toggle)
    expect(screen.queryByTestId('right-workbench')).toBeNull()
    expect(highlightedNav()).toBe('canvas')

    fireEvent.click(toggle)
    expect(screen.getByTestId('right-tab-audit')).toHaveAttribute('aria-selected', 'true')
    expect(highlightedNav()).toBe('history')
  })

  it('离开工作区回到首页后不再高亮；再次进入时右侧复位到「AI 协作」且高亮「画布」', () => {
    render(<App />)
    enterWorkspace()

    fireEvent.click(navItem('history'))
    expect(highlightedNav()).toBe('history')

    // 空白画布上新建画布：直接回到首页
    fireEvent.click(screen.getByRole('button', { name: '新建画布' }))
    expect(screen.queryByTestId('right-workbench')).toBeNull()
    expect(highlightedNav()).toBeNull()

    fireEvent.click(navItem('canvas'))
    expect(screen.getByTestId('right-tab-agent')).toHaveAttribute('aria-selected', 'true')
    expect(highlightedNav()).toBe('canvas')
  })

  it('模态弹窗打开期间，落在弹窗背后的指针与焦点不改变导航高亮；关闭后恢复跟随', async () => {
    render(<App />)
    enterWorkspace()
    const clearAllButton = screen.getByRole('button', { name: '清空所有画布' })

    // 方向一：当前高亮「AI 协作」，弹窗打开期间画布舞台上的指针按下不得把高亮改成「画布」
    fireEvent.click(navItem('agent'))
    expect(highlightedNav()).toBe('agent')
    fireEvent.click(clearAllButton)
    expect(screen.getByTestId('confirm-dialog-clear-all')).toBeTruthy()
    fireEvent.pointerDown(canvasStage())
    expect(highlightedNav()).toBe('agent')
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('confirm-dialog-clear-all')).toBeNull())

    // 方向二：当前高亮「画布」，弹窗打开期间右侧面板内的焦点不得把高亮改成「AI 协作」
    fireEvent.click(navItem('canvas'))
    expect(highlightedNav()).toBe('canvas')
    fireEvent.click(clearAllButton)
    expect(screen.getByTestId('confirm-dialog-clear-all')).toBeTruthy()
    fireEvent.focusIn(screen.getByTestId('right-tab-agent'))
    expect(highlightedNav()).toBe('canvas')
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('confirm-dialog-clear-all')).toBeNull())

    // 弹窗关闭后，同样的操作恢复改变高亮
    fireEvent.focusIn(screen.getByTestId('right-tab-agent'))
    expect(highlightedNav()).toBe('agent')
    fireEvent.pointerDown(canvasStage())
    expect(highlightedNav()).toBe('canvas')
  })
})

describe('全屏对话页：标题与入口统一为「AI 协作」，并提供「回到画布」入口（issue #155）', () => {
  it('左侧导航、右侧标签、顶栏入口菜单与页面标题四处文案一致，不再出现「Today」「专注对话视图」', async () => {
    render(<App />)
    enterWorkspace()

    const navLabel = within(navItem('agent')).getByText(AI_COLLAB_LABEL).textContent
    const tabLabel = within(screen.getByTestId('right-tab-agent')).getByText(
      AI_COLLAB_LABEL,
    ).textContent

    fireEvent.click(screen.getByTestId('canvas-more-btn'))
    const menuItem = screen.getByTestId('open-feed-view-menu-item')
    const menuLabel = within(menuItem).getByText(AI_COLLAB_LABEL).textContent
    expect(within(menuItem).getByText(/全屏对话视图/)).toBeTruthy()
    fireEvent.click(menuItem)

    const heading = screen.getByRole('heading', { level: 2, name: AI_COLLAB_LABEL })
    expect([heading.textContent, navLabel, tabLabel, menuLabel]).toEqual([
      AI_COLLAB_LABEL,
      AI_COLLAB_LABEL,
      AI_COLLAB_LABEL,
      AI_COLLAB_LABEL,
    ])
    expect(AI_COLLAB_LABEL).toBe('AI 协作')

    // 全屏对话页只有对话，主导航高亮「AI 协作」
    expect(document.querySelector('.feed-shell')?.classList.contains('view-hidden')).toBe(false)
    expect(highlightedNav()).toBe('agent')

    expect(screen.queryByText('Today')).toBeNull()
    expect(screen.queryByText(/专注对话视图/)).toBeNull()
    expect(document.body.textContent).not.toContain('Today')
    expect(document.body.textContent).not.toContain('专注对话')
  })

  it('点击标题行的「回到画布」回到画布视图，主导航高亮「画布」', async () => {
    render(<App />)
    enterWorkspace()

    fireEvent.click(screen.getByTestId('canvas-more-btn'))
    fireEvent.click(screen.getByTestId('open-feed-view-menu-item'))
    expect(screen.getByRole('heading', { level: 2, name: AI_COLLAB_LABEL })).toBeTruthy()

    const backButton = screen.getByTestId('feed-back-to-canvas')
    expect(backButton.textContent).toContain('回到画布')
    fireEvent.click(backButton)

    await waitFor(() =>
      expect(document.querySelector('.feed-shell')?.hasAttribute('hidden')).toBe(true),
    )
    expect(canvasStage()).toBeTruthy()
    expect(screen.getByTestId('right-workbench')).toBeTruthy()
    expect(highlightedNav()).toBe('canvas')
  })

  it('带指令进入工作区时先落在全屏对话页，经顶栏「打开画布」回来后高亮「画布」', async () => {
    render(<App />)

    fireEvent.change(screen.getByLabelText('指令输入'), {
      target: { value: '画一个三层架构图' },
    })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    expect(await screen.findByRole('heading', { level: 2, name: AI_COLLAB_LABEL })).toBeTruthy()
    expect(highlightedNav()).toBe('agent')

    fireEvent.click(document.querySelector('.view-toggle') as HTMLElement)
    await waitFor(() =>
      expect(document.querySelector('.feed-shell')?.hasAttribute('hidden')).toBe(true),
    )
    expect(highlightedNav()).toBe('canvas')
  })
})
