/**
 * 组 4「主动发现画布问题 -> 定位高亮 -> 交由 AI 修复」工作台交互闭环集成测试。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { App } from '../../app/App'
import {
  createEmptyCanvasDocument,
  type CanvasDocument,
  type ConnectorElement,
  type ShapeElement,
} from '../../shared/element'
import {
  DEFAULT_DOCUMENT_STORAGE_KEY,
  LocalStorageNamespaceAdapter,
  saveDocumentToStorage,
} from '../../shared/persistence'

function makeShape(id: string, text: string, x: number, y: number): ShapeElement {
  return {
    id,
    type: 'shape',
    shapeKind: 'rectangle',
    position: { x, y },
    size: { width: 160, height: 80 },
    text,
    style: {
      fill: '#ffffff',
      stroke: '#334155',
      color: '#0f172a',
    },
  }
}

function makeConnector(id: string, fromId: string, toId: string): ConnectorElement {
  return {
    id,
    type: 'connector',
    fromId,
    toId,
    position: { x: 0, y: 0 },
    size: { width: 1, height: 1 },
    style: { stroke: '#475569', arrowEnd: true },
  }
}

describe('组 4 主动发现画布体检与 AI 修复工作台闭环', () => {
  beforeEach(() => {
    window.localStorage.clear()
    vi.stubEnv('VITE_AGENT_PROVIDER', 'mock')
    vi.stubEnv('VITE_AGENT_MODEL', '')
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllEnvs()
  })

  it('在顶栏呈现五类体检建议，支持定位高亮及一键向右侧 AI 协作面板发起修复', async () => {
    const initialDoc: CanvasDocument = {
      ...createEmptyCanvasDocument(),
      elements: {
        s1: makeShape('s1', '网关服务', 80, 120),
        s2: makeShape('s2', '业务服务', 340, 120),
        s3: makeShape('s3', '网关服务', 100, 130),
        s4: makeShape('s4', '', 680, 120),
        c1: makeConnector('c1', 's1', 's2'),
        c2: makeConnector('c2', 's2', 's1'),
      },
    }
    saveDocumentToStorage(
      new LocalStorageNamespaceAdapter(),
      initialDoc,
      DEFAULT_DOCUMENT_STORAGE_KEY,
    )

    const { container } = render(<App />)
    expect(container.querySelector('.canvas-stage')).not.toBeNull()

    // 1. 顶栏体检按钮徽章展示全部 5 类结构建议
    const healthBtn = await screen.findByTestId('health-check-btn')
    expect(healthBtn.querySelector('.health-badge')?.textContent).toBe('5')

    // 2. 点击打开体检弹层，核对全部五类诊断说明
    fireEvent.click(healthBtn)
    const popover = await screen.findByTestId('health-popover')
    expect(popover.textContent).toContain('画布健康体检 · 30 分')
    expect(popover.textContent).toContain('5 项建议')
    expect(popover.textContent).toContain('孤立图形节点')
    expect(popover.textContent).toContain('重叠遮挡')
    expect(popover.textContent).toContain('双向互连环路')
    expect(popover.textContent).toContain('重复文案节点')
    expect(popover.textContent).toContain('尚未填写标题说明')

    // 3. 点击「定位高亮」选中并聚焦空白图形 s4
    const emptyTitleNode = within(popover).getByText(/尚未填写标题说明/)
    const emptyCard = emptyTitleNode.closest('.health-issue-item')
    expect(emptyCard).not.toBeNull()
    fireEvent.click(within(emptyCard as HTMLElement).getByRole('button', { name: '定位高亮' }))

    const s4Group = container.querySelector('[data-element-id="s4"]')
    expect(s4Group?.getAttribute('data-highlighted')).toBe('true')
    expect(s4Group?.getAttribute('data-focused')).toBe('true')

    // 4. 点击双向环路建议的「交由 AI 修复」，收起弹层并触发右侧 AI 协作链路
    const loopTitleNode = within(popover).getByText(/层级或流向混乱/)
    const loopCard = loopTitleNode.closest('.health-issue-item')
    expect(loopCard).not.toBeNull()
    fireEvent.click(within(loopCard as HTMLElement).getByRole('button', { name: '交由 AI 修复' }))

    expect(screen.queryByTestId('health-popover')).toBeNull()
    expect(screen.getByTestId('right-tab-agent').getAttribute('aria-selected')).toBe('true')

    const dock = screen.getByTestId('right-workbench')
    await waitFor(
      () => {
        expect(dock.querySelector('.user-bubble')?.textContent).toContain('arrange_elements')
        expect(dock.querySelectorAll('.inline-exec').length).toBeGreaterThan(0)
        expect(dock.querySelector('.agent-text')?.textContent?.trim().length).toBeGreaterThan(0)
        expect(container.querySelectorAll('[data-element-id]').length).toBeGreaterThan(6)
      },
      { timeout: 6000 },
    )
  })
})
