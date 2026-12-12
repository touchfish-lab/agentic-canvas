// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import {
  createEmptyCanvasDocument,
  type CanvasDocument,
  type ConnectorElement,
  type ShapeElement,
  type TextElement,
} from '../../shared/element'
import {
  DEFAULT_DOCUMENT_STORAGE_KEY,
  LocalStorageNamespaceAdapter,
  saveDocumentToStorage,
} from '../../shared/persistence'
import { App } from '../App'

function makeHealthyFlowDocument(): CanvasDocument {
  const title: TextElement = {
    id: 'flow-title',
    type: 'text',
    position: { x: 400, y: 70 },
    size: { width: 320, height: 36 },
    text: '示例流程',
    style: { color: '#0f172a', fontSize: 20, fontWeight: 'bold' },
  }
  const step1: ShapeElement = {
    id: 'flow-step-1',
    type: 'shape',
    shapeKind: 'rectangle',
    position: { x: 200, y: 180 },
    size: { width: 160, height: 72 },
    text: '需求输入',
    style: { fill: '#ffffff', stroke: '#334155', color: '#0f172a' },
  }
  const step2: ShapeElement = {
    id: 'flow-step-2',
    type: 'shape',
    shapeKind: 'rectangle',
    position: { x: 460, y: 180 },
    size: { width: 160, height: 72 },
    text: '结果输出',
    style: { fill: '#ffffff', stroke: '#334155', color: '#0f172a' },
  }
  const connector: ConnectorElement = {
    id: 'flow-link-1',
    type: 'connector',
    fromId: 'flow-step-1',
    toId: 'flow-step-2',
    position: { x: 0, y: 0 },
    size: { width: 1, height: 1 },
    style: { stroke: '#475569', arrowEnd: true },
  }
  return {
    ...createEmptyCanvasDocument(),
    title: '健康画布',
    elements: {
      [title.id]: title,
      [step1.id]: step1,
      [step2.id]: step2,
      [connector.id]: connector,
    },
  }
}

/** 手工新建的元素 ID 以 el-id- 开头，预置元素不带这个前缀 */
function manualElements(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[data-element-id^="el-id-"]'))
}

/** 双击元素进入行内编辑并提交文字 */
function typeInto(element: HTMLElement, text: string): void {
  fireEvent.dblClick(element)
  const editor = screen.getByTestId('inline-text-editor')
  fireEvent.change(editor, { target: { value: text } })
  fireEvent.keyDown(editor, { key: 'Enter' })
}

async function waitIdleWindow(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 2650))
  })
}

describe('工作台静默体检胶囊的创作宽限与可定位交互（#196）', () => {
  beforeEach(() => {
    window.localStorage.clear()
    vi.stubEnv('VITE_AGENT_PROVIDER', 'mock')
    vi.stubEnv('VITE_AGENT_MODEL', '')
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllEnvs()
  })

  it('刚新建的空白图形与文本框不扣分也不弹窗；定稿并停手 2.5s 后才在右下角浮现，修复后隐身', async () => {
    saveDocumentToStorage(
      new LocalStorageNamespaceAdapter(),
      makeHealthyFlowDocument(),
      DEFAULT_DOCUMENT_STORAGE_KEY,
    )
    const { container } = render(<App />)
    await screen.findByTestId('workbench-shell')
    expect(screen.queryByTestId('health-check-btn')).toBeNull()

    // 1. 从工具条连续新建空白矩形与文本框：创作宽限中，即使停手也不弹窗
    fireEvent.doubleClick(screen.getByTestId('toolbar-create-rectangle'))
    fireEvent.doubleClick(screen.getByTestId('toolbar-create-text'))
    expect(manualElements()).toHaveLength(2)
    await waitIdleWindow()
    expect(screen.queryByTestId('health-capsule')).toBeNull()

    // 2. 用户转向别处并修改已有标题文字，空白矩形定稿；停手 2.5s 后检出孤立 + 空白 2 处问题
    typeInto(
      container.querySelector('[data-element-id="flow-title"]') as HTMLElement,
      '示例流程（已更新）',
    )
    expect(screen.queryByTestId('health-capsule')).toBeNull()
    const capsule = await screen.findByTestId('health-capsule', {}, { timeout: 5000 })
    expect(capsule.textContent).toContain('检出 2 处问题')
    expect(capsule.textContent).toContain('孤立 1 · 空白 1')

    const blankRect = manualElements().find(
      (element) => element.getAttribute('data-type') === 'shape',
    )!
    fireEvent.mouseEnter(capsule)
    expect(blankRect.getAttribute('data-highlighted')).toBe('true')
    fireEvent.mouseLeave(capsule)

    // 3. 给矩形输入文字：不再算空白，仅剩 1 处孤立问题
    typeInto(blankRect, '人工补充')
    await waitFor(() => {
      expect(screen.queryByTestId('health-capsule')).toBeNull()
    })
    const afterTyping = await screen.findByTestId('health-capsule', {}, { timeout: 5000 })
    expect(afterTyping.textContent).toContain('检出 1 处问题')
    expect(afterTyping.textContent).toContain('孤立 1')

    // 4. 交给 AI 修复：自动连接后问题清零，胶囊隐身，回执出现且提示不含元素 ID
    fireEvent.click(screen.getByTestId('health-capsule-fix'))
    await screen.findByTestId('change-receipt', {}, { timeout: 6000 })
    await waitIdleWindow()
    expect(screen.queryByTestId('health-capsule')).toBeNull()
  }, 20_000)

  it('宽限只存在于当前页面：刷新后遗留的空白图形按原规则在停手后检出，且命令面板无旧体检入口', async () => {
    const first = render(<App />)
    await screen.findByTestId('workbench-shell')

    fireEvent.doubleClick(screen.getByTestId('toolbar-create-rectangle'))
    expect(document.querySelectorAll('[data-element-id]')).toHaveLength(1)
    expect(screen.queryByTestId('health-capsule')).toBeNull()

    // 模拟刷新：台账清空，空白矩形被检出
    first.unmount()
    render(<App />)
    await screen.findByTestId('workbench-shell')

    const capsule = await screen.findByTestId('health-capsule', {}, { timeout: 5000 })
    expect(capsule.textContent).toContain('检出 1 处问题')
    expect(capsule.textContent).toContain('空白 1')

    // 命令面板中不再存在旧体检入口
    fireEvent.click(screen.getByTestId('command-palette-btn'))
    const palette = screen.getByTestId('command-palette')
    fireEvent.change(palette.querySelector('input') as HTMLInputElement, {
      target: { value: '健康体检' },
    })
    expect(palette.querySelector('[data-command-id="cmd-health"]')).toBeNull()
  }, 15_000)
})
