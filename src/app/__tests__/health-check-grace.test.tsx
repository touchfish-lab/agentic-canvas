/**
 * 工作台体检的创作宽限闭环（issue #160）：刚手工新建的空白图形不立即扣分，
 * 定稿后按原规则判定，建议文案可定位且不含元素 ID。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { App } from '../App'
import {
  createEmptyCanvasDocument,
  type CanvasDocument,
  type CanvasElement,
} from '../../shared/element'
import {
  DEFAULT_DOCUMENT_STORAGE_KEY,
  LocalStorageNamespaceAdapter,
  saveDocumentToStorage,
} from '../../shared/persistence'

function shape(id: string, text: string, x: number, y: number): CanvasElement {
  return {
    id,
    type: 'shape',
    shapeKind: 'rectangle',
    position: { x, y },
    size: { width: 200, height: 84 },
    text,
    style: { fill: '#e8f2ef', stroke: '#b7cfc7', color: '#24312e' },
  }
}

/** 连线的位置与尺寸和真实文档一致，取两端节点的包围盒 */
function connector(id: string, from: CanvasElement, to: CanvasElement): CanvasElement {
  const x = Math.min(from.position.x, to.position.x)
  const y = Math.min(from.position.y, to.position.y)
  return {
    id,
    type: 'connector',
    fromId: from.id,
    toId: to.id,
    position: { x, y },
    size: {
      width: Math.max(from.position.x + from.size.width, to.position.x + to.size.width) - x,
      height: Math.max(from.position.y + from.size.height, to.position.y + to.size.height) - y,
    },
    style: { stroke: '#7a8f89', arrowEnd: true },
  }
}

/** 一张结构连通、体检满分的示例流程图（与 Mock「生成示例流程图」的版面一致） */
function makeHealthyFlowDocument(): CanvasDocument {
  const title: CanvasElement = {
    id: 'flow-title',
    type: 'text',
    position: { x: 400, y: 70 },
    size: { width: 400, height: 40 },
    text: 'Mock 示例流程',
    style: {},
  }
  const step1 = shape('flow-step-1', '用户指令', 160, 200)
  const step2 = shape('flow-step-2', 'Agent 推理', 500, 200)
  const step3 = shape('flow-step-3', '画布更新', 840, 200)
  const elements = [
    title,
    step1,
    step2,
    step3,
    connector('flow-link-1', step1, step2),
    connector('flow-link-2', step2, step3),
  ]
  return {
    ...createEmptyCanvasDocument(),
    elements: Object.fromEntries(elements.map((element) => [element.id, element])),
  }
}

/** 手工新建的元素 ID 以 el-id- 开头，预置元素不带这个前缀 */
function manualElements(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[data-element-id^="el-id-"]'))
}

function badgeText(): string | null | undefined {
  return screen.getByTestId('health-check-btn').querySelector('.health-badge')?.textContent
}

/** 双击元素进入行内编辑并提交文字 */
function typeInto(element: HTMLElement, text: string): void {
  fireEvent.dblClick(element)
  const editor = screen.getByTestId('inline-text-editor')
  fireEvent.change(editor, { target: { value: text } })
  fireEvent.keyDown(editor, { key: 'Enter' })
}

describe('工作台体检的创作宽限与可定位建议', () => {
  beforeEach(() => {
    window.localStorage.clear()
    vi.stubEnv('VITE_AGENT_PROVIDER', 'mock')
    vi.stubEnv('VITE_AGENT_MODEL', '')
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllEnvs()
  })

  it('刚新建的空白图形与文本框不扣分；定稿后按原规则判定，建议不含元素 ID', async () => {
    saveDocumentToStorage(
      new LocalStorageNamespaceAdapter(),
      makeHealthyFlowDocument(),
      DEFAULT_DOCUMENT_STORAGE_KEY,
    )
    const { container } = render(<App />)
    await screen.findByTestId('right-workbench')

    const healthBtn = screen.getByTestId('health-check-btn')
    expect(badgeText()).toBeUndefined()

    // 1. 从工具条新建矩形：尚未输入文字，不显示角标
    fireEvent.click(screen.getByTestId('toolbar-create-rectangle'))
    expect(manualElements()).toHaveLength(1)
    expect(badgeText()).toBeUndefined()

    // 2. 再新建一个文本框：仍然不扣分，体检保持满分
    fireEvent.click(screen.getByTestId('toolbar-create-text'))
    expect(manualElements()).toHaveLength(2)
    expect(badgeText()).toBeUndefined()

    fireEvent.click(healthBtn)
    const popover = screen.getByTestId('health-popover')
    expect(popover.textContent).toContain('画布健康体检 · 100 分')
    expect(popover.textContent).toContain('0 项建议')
    expect(within(popover).queryAllByTestId('health-issue-locate-btn')).toHaveLength(0)
    fireEvent.click(healthBtn) // 收起弹层
    expect(screen.queryByTestId('health-popover')).toBeNull()

    // 3. 用户转向别处：修改已有的标题文字。空白矩形已失焦，这次修改让它定稿，按原规则判定
    typeInto(
      container.querySelector('[data-element-id="flow-title"]') as HTMLElement,
      '示例流程（已更新）',
    )
    expect(badgeText()).toBe('2')

    fireEvent.click(healthBtn)
    const flagged = screen.getByTestId('health-popover')
    expect(flagged.textContent).toContain('画布健康体检 · 74 分')
    expect(flagged.textContent).toContain('2 项建议')
    // 两条建议（孤立 + 空白）都指向同一个矩形，描述可定位且不出现元素 ID
    // （新建元素落在视口中心，方位随落点而定，这里只断言「…的矩形」这一命名形式）
    expect(flagged.querySelectorAll('.health-issue-item')).toHaveLength(2)
    expect(flagged.textContent).not.toContain('el-id-')
    const emptyCard = flagged.querySelector('[data-issue-kind="empty-shape"]')
    const isolatedCard = flagged.querySelector('[data-issue-kind="isolated-node"]')
    expect(emptyCard?.textContent).toContain('1 个图形尚未填写标题说明')
    expect(emptyCard?.textContent).toMatch(/的矩形/)
    expect(isolatedCard?.textContent).toContain('发现 1 个孤立图形节点')
    expect(isolatedCard?.textContent).toMatch(/的矩形/)

    // 4. 「定位高亮」选中并聚焦问题元素
    fireEvent.click(within(emptyCard as HTMLElement).getByTestId('health-issue-locate-btn'))
    const blankRect = manualElements().find(
      (element) => element.getAttribute('data-type') === 'shape',
    )
    expect(blankRect?.getAttribute('data-highlighted')).toBe('true')
    expect(blankRect?.getAttribute('data-focused')).toBe('true')
    fireEvent.click(healthBtn) // 收起弹层

    // 5. 给矩形输入文字：不再算空白，但未连线，仍被孤立规则检出
    typeInto(blankRect as HTMLElement, '人工补充')
    expect(badgeText()).toBe('1')
    fireEvent.click(healthBtn)
    const afterTyping = screen.getByTestId('health-popover')
    expect(afterTyping.textContent).toContain('画布健康体检 · 82 分')
    expect(afterTyping.textContent).toContain('矩形「人工补充」 尚未与其余节点建立连线')
    expect(afterTyping.textContent).not.toContain('el-id-')

    // 6. 交由 AI 修复：发给右侧的提示词同样不含元素 ID，修复后回到 0 个问题、满分、无角标
    fireEvent.click(within(afterTyping).getByTestId('health-issue-fix-btn'))
    expect(screen.queryByTestId('health-popover')).toBeNull()
    await waitFor(
      () => {
        const bubble = screen.getByTestId('right-workbench').querySelector('.user-bubble')
        expect(bubble?.textContent).toContain('connect_elements')
        expect(bubble?.textContent).not.toContain('el-id-')
      },
      { timeout: 6000 },
    )
    await waitFor(
      () => {
        expect(badgeText()).toBeUndefined()
      },
      { timeout: 6000 },
    )
    fireEvent.click(healthBtn)
    expect(screen.getByTestId('health-popover').textContent).toContain('画布健康体检 · 100 分')
  })

  it('宽限只存在于当前页面：刷新后遗留的空白图形按原规则判定', async () => {
    const first = render(<App />)
    fireEvent.click(screen.getByRole('button', { name: '从空白画布开始' }))
    await screen.findByTestId('right-workbench')

    fireEvent.click(screen.getByTestId('toolbar-create-rectangle'))
    expect(document.querySelectorAll('[data-element-id]')).toHaveLength(1)
    expect(badgeText()).toBeUndefined()

    // 模拟刷新：画布从 localStorage 恢复，台账清空
    first.unmount()
    render(<App />)
    await screen.findByTestId('right-workbench')

    expect(document.querySelectorAll('[data-element-id]')).toHaveLength(1)
    expect(badgeText()).toBe('1')
    fireEvent.click(screen.getByTestId('health-check-btn'))
    expect(screen.getByTestId('health-popover').textContent).toContain('1 个图形尚未填写标题说明')
  })

  it('命令面板里的体检提示与顶栏角标使用同一份体检结果', async () => {
    saveDocumentToStorage(
      new LocalStorageNamespaceAdapter(),
      makeHealthyFlowDocument(),
      DEFAULT_DOCUMENT_STORAGE_KEY,
    )
    render(<App />)
    await screen.findByTestId('right-workbench')

    fireEvent.click(screen.getByTestId('toolbar-create-rectangle'))
    expect(badgeText()).toBeUndefined()

    fireEvent.click(screen.getByTestId('command-palette-btn'))
    const palette = screen.getByTestId('command-palette')
    fireEvent.change(palette.querySelector('input') as HTMLInputElement, {
      target: { value: '健康体检' },
    })
    expect(palette.textContent).toContain('0 项建议')
  })
})
