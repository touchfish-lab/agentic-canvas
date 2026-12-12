/**
 * 画布即主界面工作台外壳(issue #191)单元测试:
 * 1) WorkbenchShell 暴露 commandBar / changeReceipt / healthCapsule / drawer 四个插槽, 未传入时不渲染任何占位 DOM;
 * 2) drawerPreference 读写与损坏值 / 不可用存储兜底;
 * 3) 清空 localStorage 冷启动直接进入画布工作台, 不存在 LandingHero 节点, 抽屉默认收起;
 * 4) 已有多张画布时冷启动打开最近更新的那一张;
 * 5) 抽屉展开 / 收起状态跨刷新持久保存, 专注模式进出不污染持久化偏好;
 * 6) 侧栏支持导入画布文件(.json)。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { App } from '../App'
import { createCanvasSession, saveCanvasSessions } from '../canvasSessions'
import { DRAWER_OPEN_KEY, loadDrawerOpen, saveDrawerOpen } from '../drawerPreference'
import { WorkbenchShell } from '../ui/WorkbenchShell'
import { createEmptyCanvasDocument } from '../../shared/element'

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  window.history.replaceState({}, '', '/')
  vi.stubEnv('VITE_AGENT_PROVIDER', 'mock')
  vi.stubEnv('VITE_AGENT_MODEL', '')
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('WorkbenchShell 插槽契约(#191)', () => {
  it('未传入四个可选插槽时,不渲染任何占位 DOM', () => {
    const { container } = render(
      <WorkbenchShell
        topbar={<header data-testid="test-topbar">topbar</header>}
        stage={<div data-testid="test-stage">stage</div>}
        drawerOpen={false}
      />,
    )

    expect(screen.getByTestId('test-topbar')).toBeTruthy()
    expect(screen.getByTestId('test-stage')).toBeTruthy()
    expect(container.querySelector('.workbench-slot')).toBeNull()
    expect(screen.queryByTestId('workbench-slot-command-bar')).toBeNull()
    expect(screen.queryByTestId('workbench-slot-change-receipt')).toBeNull()
    expect(screen.queryByTestId('workbench-slot-health-capsule')).toBeNull()
    expect(screen.getByTestId('workspace-body').children).toHaveLength(1)
  })

  it('传入 null / false / 空串同样不渲染占位 DOM;传入节点时按插槽挂载并按 drawerOpen 控制抽屉', () => {
    const { rerender } = render(
      <WorkbenchShell
        topbar={<header>topbar</header>}
        stage={<div>stage</div>}
        commandBar={null}
        changeReceipt={false}
        healthCapsule=""
        drawer={<aside data-testid="test-drawer">drawer</aside>}
        drawerOpen={false}
      />,
    )

    expect(screen.queryByTestId('workbench-slot-command-bar')).toBeNull()
    expect(screen.queryByTestId('workbench-slot-change-receipt')).toBeNull()
    expect(screen.queryByTestId('workbench-slot-health-capsule')).toBeNull()
    expect(screen.queryByTestId('test-drawer')).toBeNull()

    rerender(
      <WorkbenchShell
        topbar={<header>topbar</header>}
        stage={<div>stage</div>}
        commandBar={<div data-testid="slot-cmd">cmd</div>}
        changeReceipt={<div data-testid="slot-receipt">receipt</div>}
        healthCapsule={<div data-testid="slot-health">health</div>}
        drawer={<aside data-testid="test-drawer">drawer</aside>}
        drawerOpen={true}
        drawerWidth={360}
      />,
    )

    expect(
      within(screen.getByTestId('workbench-slot-command-bar')).getByTestId('slot-cmd'),
    ).toBeTruthy()
    expect(
      within(screen.getByTestId('workbench-slot-change-receipt')).getByTestId('slot-receipt'),
    ).toBeTruthy()
    expect(
      within(screen.getByTestId('workbench-slot-health-capsule')).getByTestId('slot-health'),
    ).toBeTruthy()
    expect(screen.getByTestId('test-drawer')).toBeTruthy()
    expect(screen.getByTestId('workspace-body')).toHaveAttribute('data-drawer-open', 'true')
  })
})

describe('drawerPreference 持久化(#191)', () => {
  it('默认返回 false, 写入 true / false 后能读回, 损坏值或不可用存储安全回落为 false', () => {
    expect(loadDrawerOpen()).toBe(false)
    expect(saveDrawerOpen(true)).toBe(true)
    expect(window.localStorage.getItem(DRAWER_OPEN_KEY)).toBe('true')
    expect(loadDrawerOpen()).toBe(true)

    expect(saveDrawerOpen(false)).toBe(true)
    expect(loadDrawerOpen()).toBe(false)

    window.localStorage.setItem(DRAWER_OPEN_KEY, 'corrupted')
    expect(loadDrawerOpen()).toBe(false)

    const brokenStorage = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('quota')
      },
    }
    expect(loadDrawerOpen(brokenStorage)).toBe(false)
    expect(saveDrawerOpen(true, brokenStorage)).toBe(false)
  })
})

describe('画布即主界面冷启动、抽屉记忆与侧栏导入(#191)', () => {
  it('清空 localStorage 冷启动直接进入画布工作台,不存在 LandingHero,抽屉默认收起', () => {
    const { container } = render(<App autoSyncProviderSettings={false} />)

    expect(container.querySelector('.app-shell.is-workspace')).not.toBeNull()
    expect(container.querySelector('.app-shell.is-landing')).toBeNull()
    expect(container.querySelector('main.landing')).toBeNull()
    expect(screen.getByTestId('workbench-shell')).toBeTruthy()
    expect(container.querySelector('[data-component="canvas-view"] svg')).not.toBeNull()
    expect(screen.queryByTestId('right-workbench')).toBeNull()
    expect(screen.getByTestId('toggle-right-workbench-btn')).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  })

  it('已有多张画布时冷启动,打开的是最近更新的那一张', () => {
    const older = {
      ...createCanvasSession('旧画布', createEmptyCanvasDocument()),
      id: 'canvas-old',
      updatedAt: 1_700_000_000_000,
    }
    const newest = {
      ...createCanvasSession('最新画布', createEmptyCanvasDocument()),
      id: 'canvas-newest',
      updatedAt: 1_700_000_900_000,
    }
    const middle = {
      ...createCanvasSession('中间画布', createEmptyCanvasDocument()),
      id: 'canvas-mid',
      updatedAt: 1_700_000_500_000,
    }
    // 即使 activeId 指向较旧画布,冷启动仍打开 updatedAt 最新的那一张
    saveCanvasSessions({ sessions: [older, middle, newest], activeId: older.id })

    render(<App autoSyncProviderSettings={false} />)

    expect(screen.getByTestId('canvas-title')).toHaveTextContent('最新画布')
  })

  it('抽屉开合跨刷新保持记忆,专注模式临时隐藏不改写本地抽屉偏好', () => {
    const first = render(<App autoSyncProviderSettings={false} />)
    expect(screen.queryByTestId('right-workbench')).toBeNull()

    // 展开抽屉并写入持久化
    fireEvent.click(screen.getByTestId('toggle-right-workbench-btn'))
    expect(screen.getByTestId('right-workbench')).toBeTruthy()
    expect(window.localStorage.getItem(DRAWER_OPEN_KEY)).toBe('true')

    // 进入专注模式时抽屉临时收起,但持久化偏好保持 true
    fireEvent.keyDown(window, { key: 'f', ctrlKey: true, shiftKey: true })
    expect(screen.queryByTestId('right-workbench')).toBeNull()
    expect(window.localStorage.getItem(DRAWER_OPEN_KEY)).toBe('true')

    // 退出专注模式恢复展开
    fireEvent.keyDown(window, { key: 'f', ctrlKey: true, shiftKey: true })
    expect(screen.getByTestId('right-workbench')).toBeTruthy()

    // 模拟刷新:抽屉保持展开
    first.unmount()
    const second = render(<App autoSyncProviderSettings={false} />)
    expect(screen.getByTestId('right-workbench')).toBeTruthy()
    expect(screen.getByTestId('toggle-right-workbench-btn')).toHaveAttribute('aria-pressed', 'true')

    // 收起后再刷新:保持收起
    fireEvent.click(screen.getByTestId('drawer-close-btn'))
    expect(screen.queryByTestId('right-workbench')).toBeNull()
    second.unmount()

    render(<App autoSyncProviderSettings={false} />)
    expect(screen.queryByTestId('right-workbench')).toBeNull()
  })

  it('侧栏支持导入画布文件(.json)并立即载入新画布', async () => {
    const { container } = render(<App autoSyncProviderSettings={false} />)

    const importedDoc = {
      ...createEmptyCanvasDocument(),
      title: '侧栏导入架构图',
      elements: {
        'el-side-1': {
          id: 'el-side-1',
          type: 'text',
          position: { x: 100, y: 100 },
          size: { width: 180, height: 48 },
          text: '来自侧栏导入',
          style: {},
        },
      },
    }
    const file = new File([JSON.stringify(importedDoc)], 'sidebar-import.json', {
      type: 'application/json',
    })
    Object.defineProperty(file, 'text', {
      value: () => Promise.resolve(JSON.stringify(importedDoc)),
    })

    const sidebar = screen.getByRole('complementary', { name: '工作区导航' })
    expect(within(sidebar).getByTestId('sidebar-import-canvas-btn')).toBeTruthy()
    fireEvent.change(within(sidebar).getByTestId('sidebar-import-canvas-input'), {
      target: { files: [file] },
    })

    await waitFor(() => {
      expect(container.textContent).toContain('来自侧栏导入')
    })
    expect(screen.getByTestId('canvas-title')).toHaveTextContent('侧栏导入架构图')
    expect(screen.getByTestId('app-global-toast').textContent).toContain(
      '已导入画布「侧栏导入架构图」',
    )
  })
})
