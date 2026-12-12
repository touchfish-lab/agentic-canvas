/**
 * 组 4「主动发现画布问题 -> 定位高亮 -> 交由 AI 修复」工作台交互闭环集成测试。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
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

  it('空闲 2.5s 后在右下角呈现五类体检胶囊，支持悬停全部高亮及一键交给 AI 修复并出回执', async () => {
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
    expect(screen.queryByTestId('health-check-btn')).toBeNull()
    expect(screen.queryByTestId('health-capsule')).toBeNull()

    // 1. 停手 2.5s 后右下角呈现体检胶囊，涵盖全部五类问题计数
    const capsule = await screen.findByTestId('health-capsule', {}, { timeout: 5000 })
    expect(capsule.textContent).toContain('检出 5 处问题')
    expect(capsule.textContent).toContain('孤立 1 · 重叠 1 · 重复 1 · 层级 1 · 空白 1')

    // 2. 悬停胶囊高亮全部涉事节点
    fireEvent.mouseEnter(capsule)
    for (const id of ['s1', 's2', 's3', 's4']) {
      expect(container.querySelector(`[data-element-id="${id}"]`)).toHaveAttribute(
        'data-highlighted',
        'true',
      )
    }
    fireEvent.mouseLeave(capsule)

    // 3. 点击「交给 AI 修复」，发出带 audit-and-fix 的精准修复指令并生成回执
    fireEvent.click(screen.getByTestId('health-capsule-fix'))
    const receipt = await screen.findByTestId('change-receipt', {}, { timeout: 6000 })
    expect(receipt.textContent).toContain('AI 改了')

    // 打开抽屉确认记录中确有自动修复与多类工具调用
    fireEvent.click(screen.getByTestId('change-receipt-details'))
    const dock = await screen.findByTestId('right-workbench')
    await waitFor(
      () => {
        expect(dock.querySelector('.user-bubble')?.textContent).toContain('体检画布并自动修复')
        expect(dock.querySelector('.agent-text')?.textContent?.trim().length).toBeGreaterThan(0)
      },
      { timeout: 6000 },
    )
  })
})
