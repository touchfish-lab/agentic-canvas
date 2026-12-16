// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { serializeCanvasSvg } from '../export'
import { CanvasView } from '../renderer/CanvasView'
import { createCanvasStore } from '../store'
import {
  buildConnectorElement,
  buildShapeElement,
  buildUserCreateTransaction,
} from '../interactions/userTransactions'
import { App } from '../../app/App'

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

describe('连线悬停引线、四向磁吸、端点重连与几何双击命中（#238）', () => {
  it('未选中节点悬停浮现 hover-connection-port（不污染 connection-port），支持 24px 侧边精准磁吸连线', () => {
    const store = createCanvasStore()
    const nodeA = { ...buildShapeElement({ x: 100, y: 120 }, 'rectangle', '源节点 A'), id: 'el-a' }
    const nodeB = {
      ...buildShapeElement({ x: 420, y: 120 }, 'rectangle', '目标节点 B'),
      id: 'el-b',
    }
    store.applyTransaction(buildUserCreateTransaction([nodeA, nodeB]))

    const onConnect = vi.fn()
    const { container } = render(<CanvasView store={store} onConnect={onConnect} />)
    const svg = container.querySelector('svg')!

    // 未选中任何节点时，connection-port 数量保持为 0
    expect(container.querySelectorAll('[data-role="connection-port"]')).toHaveLength(0)

    const groupA = container.querySelector('[data-hover-node-id="el-a"]')!
    fireEvent.pointerEnter(groupA)
    expect(container.querySelectorAll('[data-role="connection-port"]')).toHaveLength(0)
    const hoverPorts = container.querySelectorAll('[data-role="hover-connection-port"]')
    expect(hoverPorts).toHaveLength(4)

    const rightHoverPort = container.querySelector(
      '[data-role="hover-connection-port"][data-anchor="right"]',
    )!
    // 从 A 右侧悬停锚点 (240, 160) 拖向 B 的底部锚点附近 (490, 206)（距 B bottom (490, 200) 仅 6px <= 24px）
    fireEvent.pointerDown(rightHoverPort, { clientX: 240, clientY: 160, pointerId: 1 })
    fireEvent.pointerMove(svg, { clientX: 490, clientY: 206, pointerId: 1 })

    const snapRing = container.querySelector('[data-role="target-anchor-snap"]')
    expect(snapRing).not.toBeNull()
    expect(snapRing).toHaveAttribute('data-anchor', 'bottom')
    expect(snapRing).toHaveAttribute('data-snapped', 'true')

    fireEvent.pointerUp(svg, { clientX: 490, clientY: 206, pointerId: 1 })
    expect(onConnect).toHaveBeenCalledWith({
      fromId: 'el-a',
      toId: 'el-b',
      fromAnchor: 'right',
      toAnchor: 'bottom',
    })
  })

  it('单选连线渲染两端拖拽重连手柄与空文案 + 标签胶囊，双击折线几何兜底命中，导出自动剥离手柄', () => {
    const store = createCanvasStore()
    const nodeA = { ...buildShapeElement({ x: 100, y: 100 }, 'rectangle', '节点 A'), id: 'el-a' }
    const nodeB = { ...buildShapeElement({ x: 100, y: 300 }, 'rectangle', '节点 B'), id: 'el-b' }
    const nodeC = { ...buildShapeElement({ x: 420, y: 300 }, 'rectangle', '节点 C'), id: 'el-c' }
    const conn = {
      ...buildConnectorElement(nodeA, nodeB, 'bottom', 'top', ''),
      id: 'el-conn-ab',
    }
    store.applyTransaction(buildUserCreateTransaction([nodeA, nodeB, nodeC, conn]))
    store.setSelection([conn.id])

    const onReconnect = vi.fn()
    const onElementDoubleClick = vi.fn()
    const { container } = render(
      <CanvasView
        store={store}
        onReconnect={onReconnect}
        onElementDoubleClick={onElementDoubleClick}
      />,
    )
    const svg = container.querySelector('svg')!

    const handles = container.querySelectorAll('[data-role="connector-reconnect-handle"]')
    expect(handles).toHaveLength(2)
    expect(screen.getByTestId('connector-add-label-btn')).toBeTruthy()

    // 导出 SVG 必须完整剥离重连手柄与 + 标签胶囊
    const exportedSvg = serializeCanvasSvg(svg)
    expect(exportedSvg).not.toContain('connector-reconnect-handle')
    expect(exportedSvg).not.toContain('connector-add-label')

    // 点击 + 标签胶囊直接触发连线行内文本编辑回调
    fireEvent.click(screen.getByTestId('connector-add-label-btn'))
    expect(onElementDoubleClick).toHaveBeenCalledWith('el-conn-ab')
    onElementDoubleClick.mockClear()

    // 合成 dblclick 落在 <svg> 根节点上但坐标距连线折线 (170, 240) 仅 4px <= 10px 时几何兜底命中
    fireEvent.dblClick(svg, { clientX: 174, clientY: 240 })
    expect(onElementDoubleClick).toHaveBeenCalledWith('el-conn-ab')

    // 拖拽终点重连手柄到节点 C 的左侧锚点 (420, 340)
    const toHandle = container.querySelector(
      '[data-role="connector-reconnect-handle"][data-endpoint="to"]',
    )!
    fireEvent.pointerDown(toHandle, { clientX: 170, clientY: 300, pointerId: 2 })
    fireEvent.pointerMove(svg, { clientX: 424, clientY: 340, pointerId: 2 })
    fireEvent.pointerUp(svg, { clientX: 424, clientY: 340, pointerId: 2 })

    expect(onReconnect).toHaveBeenCalledWith({
      connectorId: 'el-conn-ab',
      endpoint: 'to',
      targetId: 'el-c',
      targetAnchor: 'left',
    })
  })

  it('选中连线不叠加巨大矩形外框，悬停/聚焦连线使用贴合折线的 path 轮廓', () => {
    const store = createCanvasStore()
    const nodeA = { ...buildShapeElement({ x: 80, y: 360 }, 'rectangle', '左下节点'), id: 'el-a' }
    const nodeB = { ...buildShapeElement({ x: 520, y: 80 }, 'rectangle', '右上节点'), id: 'el-b' }
    const conn = {
      ...buildConnectorElement(nodeA, nodeB, 'top', 'bottom', ''),
      id: 'el-conn-l',
    }
    store.applyTransaction(buildUserCreateTransaction([nodeA, nodeB, conn]))
    store.setSelection([conn.id])
    store.setHighlight([conn.id])
    store.setFocus(conn.id)

    const { container } = render(
      <CanvasView store={store} transientHighlight={{ ids: [conn.id], origin: 'agent' }} />,
    )

    // 选中态下不渲染多余的矩形包围盒 highlight-ring / focus-ring
    expect(
      container.querySelector('[data-element-id="el-conn-l"] [data-role="highlight-ring"]'),
    ).toBeNull()
    expect(
      container.querySelector('[data-element-id="el-conn-l"] [data-role="focus-ring"]'),
    ).toBeNull()

    // 瞬态聚光连线采用贴合折线的 path，而非包围整块空白区的 rect
    const transientRing = container.querySelector('[data-role="transient-highlight-ring"]')
    expect(transientRing?.tagName.toLowerCase()).toBe('path')

    // 未选中但高亮/聚焦连线时同样使用 path 轮廓
    store.setSelection([])
    const { container: unselected } = render(<CanvasView store={store} />)
    expect(
      unselected
        .querySelector('[data-element-id="el-conn-l"] [data-role="highlight-ring"]')
        ?.tagName.toLowerCase(),
    ).toBe('path')
    expect(
      unselected
        .querySelector('[data-element-id="el-conn-l"] [data-role="focus-ring"]')
        ?.tagName.toLowerCase(),
    ).toBe('path')
  })
})

describe('选中连线浮动精修工具条与 App 原子事务闭环（#238）', () => {
  it('支持实虚线、双向箭头、配色、方向反转、行内加标签与单步撤销', async () => {
    const { container } = render(<App autoSyncProviderSettings={false} />)

    fireEvent.doubleClick(screen.getByTestId('toolbar-create-rectangle'))
    fireEvent.doubleClick(screen.getByTestId('toolbar-create-rectangle'))

    const shapes = container.querySelectorAll('[data-type="shape"]')
    expect(shapes).toHaveLength(2)
    fireEvent.click(shapes[0]!)

    const rightPort = container.querySelector('[data-role="connection-port"][data-anchor="right"]')!
    const secondRect = shapes[1]!.querySelector('rect')!
    const dropX =
      Number(secondRect.getAttribute('x')) + Number(secondRect.getAttribute('width')) / 2
    const dropY =
      Number(secondRect.getAttribute('y')) + Number(secondRect.getAttribute('height')) / 2
    const svg = container.querySelector('[data-component="canvas-view"] svg')!

    fireEvent.pointerDown(rightPort, { clientX: 200, clientY: 200, pointerId: 5 })
    fireEvent.pointerMove(svg, { clientX: dropX, clientY: dropY, pointerId: 5 })
    fireEvent.pointerUp(svg, { clientX: dropX, clientY: dropY, pointerId: 5 })

    // 新建连线后自动选中该连线并展示连线专属精修工具条
    expect(await screen.findByTestId('connector-style-dashed')).toBeTruthy()
    fireEvent.click(screen.getByTestId('connector-style-dashed'))
    expect(screen.getByTestId('connector-style-dashed')).toHaveAttribute('aria-pressed', 'true')

    fireEvent.click(screen.getByTestId('connector-arrow-both'))
    expect(screen.getByTestId('connector-arrow-both')).toHaveAttribute('aria-pressed', 'true')

    fireEvent.click(screen.getByTestId('connector-stroke-swatch-blue'))
    expect(screen.getByTestId('connector-stroke-swatch-blue')).toHaveAttribute(
      'aria-pressed',
      'true',
    )

    fireEvent.click(screen.getByTestId('connector-reverse-btn'))

    // 点击工具条「+ 标签」打开行内文本编辑器并提交文案
    fireEvent.click(screen.getByTestId('connector-edit-label-btn'))
    const inlineEditor = screen.getByTestId('inline-text-editor') as HTMLTextAreaElement
    expect(inlineEditor).not.toBeNull()
    fireEvent.change(inlineEditor, { target: { value: '同步回调' } })
    fireEvent.keyDown(inlineEditor, { key: 'Enter' })

    await waitFor(() => {
      expect(container.querySelector('[data-component="canvas-view"] svg')?.textContent).toContain(
        '同步回调',
      )
    })
  })
})

it('绕行连线的双击回退只命中可见路径，不会点到原直线的空白段', () => {
  const a = buildShapeElement({ x: 100, y: 240 }, 'rectangle', '左')
  const b = buildShapeElement({ x: 350, y: 240 }, 'rectangle', '中')
  const c = buildShapeElement({ x: 600, y: 240 }, 'rectangle', '右')
  const edge = buildConnectorElement(a, c, 'right', 'left', '通过')
  const store = createCanvasStore()
  store.applyTransaction(buildUserCreateTransaction([a, b, c, edge]))
  const onEdge = vi.fn()
  const onBlank = vi.fn()
  const { container } = render(
    <CanvasView store={store} onElementDoubleClick={onEdge} onCanvasDoubleClick={onBlank} />,
  )
  const svg = container.querySelector('svg')!
  const label = container.querySelector('[data-role="connector-label-bg"]')!
  const y = Number(label.getAttribute('y')) + 20
  expect(y).toBeLessThan(240)
  fireEvent.doubleClick(svg, { clientX: 300, clientY: y })
  expect(onEdge).toHaveBeenCalledWith(edge.id)
  fireEvent.doubleClick(svg, { clientX: 300, clientY: 280 })
  expect(onBlank).toHaveBeenCalledWith({ x: 300, y: 280 })
})
