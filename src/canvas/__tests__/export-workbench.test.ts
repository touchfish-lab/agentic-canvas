// @vitest-environment jsdom
/**
 * 导出工作台单元测试（issue #294）：
 * 1. computeExportRegion：完整画板 / 自适应内容 / 仅选中的取景计算与回退；
 * 2. serializeCanvasSvg：取景、背景与仅选中过滤，且三项都缺省时输出与升级前完全一致；
 * 3. clampPngScale：超大尺寸自动降倍率；
 * 4. 导出偏好：默认值、损坏值逐项回落、默认设置换算后与旧导出参数一致；
 * 5. copyCanvasPngToClipboard：环境不支持时给出原因而非静默失败。
 */

import { describe, expect, it } from 'vitest'
import {
  clampPngScale,
  pngDimensions,
  computeExportRegion,
  copyCanvasPngToClipboard,
  MAX_PNG_SIDE,
  serializeCanvasSvg,
} from '../export'
import {
  createEmptyCanvasDocument,
  type CanvasDocument,
  type CanvasElement,
  type ConnectorElement,
  type ShapeElement,
} from '../../shared/element'
import {
  DEFAULT_EXPORT_LAYOUT,
  EXPORT_LAYOUT_KEY,
  effectiveExportRegion,
  loadExportLayout,
  resolveExportOptions,
  saveExportLayout,
} from '../../app/exportPreference'

const SVG_NS = 'http://www.w3.org/2000/svg'
const BOARD = { width: 1200, height: 800 }

function shape(id: string, x: number, y: number, width = 100, height = 60): ShapeElement {
  return {
    id,
    type: 'shape',
    shapeKind: 'rectangle',
    position: { x, y },
    size: { width, height },
    text: id,
    style: {},
  }
}

function connector(id: string, fromId: string, toId: string): ConnectorElement {
  return {
    id,
    type: 'connector',
    fromId,
    toId,
    position: { x: 0, y: 0 },
    size: { width: 0, height: 0 },
    style: {},
  }
}

function doc(...elements: CanvasElement[]): CanvasDocument {
  return {
    ...createEmptyCanvasDocument(),
    elements: Object.fromEntries(elements.map((element) => [element.id, element])),
  }
}

function node<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attributes: Record<string, string> = {},
): SVGElementTagNameMap[K] {
  const element = document.createElementNS(SVG_NS, tag)
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value)
  return element
}

/** 与 CanvasView 同结构:背景、网格、连线层、节点层(节点外包一层悬停分组) */
function buildSvg(): SVGSVGElement {
  const svg = node('svg', { width: '1200', height: '800', viewBox: '0 0 1200 800' })
  svg.appendChild(
    node('rect', {
      'data-role': 'canvas-background',
      x: '0',
      y: '0',
      width: '1200',
      height: '800',
      fill: '#14171c',
    }),
  )
  svg.appendChild(
    node('rect', { x: '0', y: '0', width: '1200', height: '800', fill: 'url(#canvas-dot-grid)' }),
  )
  const connectors = node('g', { 'data-layer': 'connectors' })
  const link = node('g', { 'data-element-id': 'link', 'data-type': 'connector' })
  link.appendChild(node('path', { d: 'M 0 0 L 10 10' }))
  connectors.appendChild(link)
  svg.appendChild(connectors)
  const nodes = node('g', { 'data-layer': 'nodes' })
  for (const id of ['a', 'b', 'c']) {
    const hover = node('g', { 'data-hover-node-id': id })
    const group = node('g', { 'data-element-id': id, 'data-type': 'shape' })
    group.appendChild(node('rect', { x: '0', y: '0', width: '10', height: '10' }))
    hover.appendChild(group)
    nodes.appendChild(hover)
  }
  svg.appendChild(nodes)
  return svg
}

describe('computeExportRegion 取景计算（#294）', () => {
  const document = doc(
    shape('a', 100, 100),
    shape('b', 400, 300),
    shape('outside', 1300, 900),
    connector('link', 'a', 'b'),
  )

  it('完整画板返回 0,0,W,H', () => {
    expect(computeExportRegion(document, 'board', [], BOARD)).toEqual({
      region: { x: 0, y: 0, width: 1200, height: 800 },
    })
  })

  it('自适应内容覆盖全部元素（含画板外元素）并留白', () => {
    const result = computeExportRegion(document, 'content', [], BOARD, 20)!
    expect(result.onlyElementIds).toBeUndefined()
    const { region } = result
    expect(region.x).toBeLessThanOrEqual(100 - 20)
    expect(region.y).toBeLessThanOrEqual(100 - 20)
    expect(region.x + region.width).toBeGreaterThanOrEqual(1400 + 20)
    expect(region.y + region.height).toBeGreaterThanOrEqual(960 + 20)
  })

  it('空画布的自适应内容回退为完整画板', () => {
    expect(computeExportRegion(doc(), 'content', [], BOARD)?.region).toEqual({
      x: 0,
      y: 0,
      width: 1200,
      height: 800,
    })
  })

  it('仅选中：只包含选中节点与两端都被选中的连线', () => {
    const both = computeExportRegion(document, 'selection', ['a', 'b'], BOARD, 0)!
    expect([...both.onlyElementIds!].sort()).toEqual(['a', 'b', 'link'])
    expect(both.region).toEqual({ x: 100, y: 100, width: 400, height: 260 })

    const single = computeExportRegion(document, 'selection', ['a'], BOARD, 0)!
    expect(single.onlyElementIds).toEqual(['a'])
    expect(single.region.width).toBeGreaterThanOrEqual(64)
  })

  it('自适应和仅选中都为选区外障碍物造成的绕行长标签留白（#330）', () => {
    const edge: ConnectorElement = {
      ...connector('edge', 'a', 'b'),
      fromAnchor: 'bottom',
      toAnchor: 'top',
      text: '需要申请人重新上传个人身份证件与授权文件后进行人工审核',
    }
    // 障碍物处于直连旁侧时，标签沿直线空白区避让，导出区仍包含探出卡片外沿的长标签。
    const sideBlocked = doc(
      shape('a', -170, 80, 140, 80),
      shape('b', -170, 450, 140, 80),
      shape('outside', 17, 265, 140, 80),
      edge,
    )
    const sideContent = computeExportRegion(sideBlocked, 'content', [], BOARD)!
    const sideSelection = computeExportRegion(sideBlocked, 'selection', ['a', 'b'], BOARD)!
    expect(sideContent.region.x).toBeLessThan(-170 - 32)
    expect(sideSelection.region.x).toBe(sideContent.region.x)
    expect(sideSelection.onlyElementIds).toEqual(['a', 'b', 'edge'])

    // 选区外障碍物直接阻挡直连路径时，连线向左绕行，自适应与仅选中均为绕行路径与长标签留足外边距。
    const centerBlocked = doc(
      shape('a', -170, 80, 140, 80),
      shape('b', -170, 450, 140, 80),
      shape('outside', -170, 265, 140, 80),
      edge,
    )
    const content = computeExportRegion(centerBlocked, 'content', [], BOARD)!
    const selection = computeExportRegion(centerBlocked, 'selection', ['a', 'b'], BOARD)!
    expect(content.region.x).toBeLessThan(sideContent.region.x)
    expect(selection.region).toEqual(content.region)
    expect(selection.onlyElementIds).toEqual(['a', 'b', 'edge'])
  })

  it('仅选中但只选了连线或没有选中时返回 null', () => {
    expect(computeExportRegion(document, 'selection', [], BOARD)).toBeNull()
    expect(computeExportRegion(document, 'selection', ['link'], BOARD)).toBeNull()
  })

  it('选中场景框时连同场景内子元素一起导出', () => {
    const scene: CanvasElement = {
      id: 'scene',
      type: 'scene',
      template: 'timeline',
      spec: {},
      title: '时间线',
      position: { x: 0, y: 0 },
      size: { width: 300, height: 200 },
      style: {},
    }
    const child: CanvasElement = { ...shape('child', 20, 20), sceneId: 'scene' }
    const result = computeExportRegion(doc(scene, child), 'selection', ['scene'], BOARD)!
    expect([...result.onlyElementIds!].sort()).toEqual(['child', 'scene'])
  })
})

describe('serializeCanvasSvg 取景 / 背景 / 仅选中（#294）', () => {
  it('三项都缺省时与不传参数的输出完全一致', () => {
    const svg = buildSvg()
    expect(serializeCanvasSvg(svg, { includeAttributionBadges: false })).toBe(
      serializeCanvasSvg(svg),
    )
    expect(serializeCanvasSvg(svg, { background: 'theme' })).toBe(serializeCanvasSvg(svg))
  })

  it('取景改写 viewBox 与宽高，并让主题底色与网格铺满取景区域', () => {
    const markup = serializeCanvasSvg(buildSvg(), {
      region: { x: -40, y: -20, width: 1500, height: 1000 },
    })
    // 直接核对序列化文本：jsdom 的 XMLSerializer 会重复 xmlns，DOMParser 会因此报 parsererror
    expect(markup).toContain('viewBox="-40 -20 1500 1000"')
    expect(markup).toContain('<svg xmlns="http://www.w3.org/2000/svg" width="1500" height="1000"')
    expect(markup).toContain(
      '<rect data-role="canvas-background" x="-40" y="-20" width="1500" height="1000"',
    )
    expect(markup).toContain(
      '<rect x="-40" y="-20" width="1500" height="1000" fill="url(#canvas-dot-grid)"/>',
    )
  })

  it('透明背景移除底色与网格；纯白背景改为白底并去掉网格', () => {
    const transparent = serializeCanvasSvg(buildSvg(), { background: 'transparent' })
    expect(transparent).not.toContain('canvas-background')
    expect(transparent).not.toContain('url(#canvas-dot-grid)')

    const white = serializeCanvasSvg(buildSvg(), { background: 'white' })
    expect(white).toContain('fill="#ffffff"')
    expect(white).not.toContain('#14171c')
    expect(white).not.toContain('url(#canvas-dot-grid)')
  })

  it('仅选中时移除未选中元素及其悬停外层，保留选中元素', () => {
    const markup = serializeCanvasSvg(buildSvg(), { onlyElementIds: ['a', 'link'] })
    expect(markup).toContain('data-element-id="a"')
    expect(markup).toContain('data-element-id="link"')
    expect(markup).not.toContain('data-element-id="b"')
    expect(markup).not.toContain('data-hover-node-id="b"')
    expect(markup).not.toContain('data-element-id="c"')
  })

  it('序列化不修改画布上的原始 SVG', () => {
    const svg = buildSvg()
    const before = svg.outerHTML
    serializeCanvasSvg(svg, {
      region: { x: 0, y: 0, width: 10, height: 10 },
      background: 'transparent',
      onlyElementIds: ['a'],
    })
    expect(svg.outerHTML).toBe(before)
  })
})

describe('clampPngScale 单边像素上限（#294）', () => {
  it('普通尺寸保持倍率，超大尺寸降到单边不超过上限', () => {
    expect(clampPngScale(1200, 800, 2)).toBe(2)
    const scale = clampPngScale(6000, 1000, 3)
    expect(6000 * scale).toBeLessThanOrEqual(MAX_PNG_SIDE)
  })
})

describe('导出工作台偏好（#294）', () => {
  function memory(initial: Record<string, string> = {}) {
    const data = new Map(Object.entries(initial))
    return {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => void data.set(key, value),
    }
  }

  it('未设置或损坏时回落默认值，字段非法时逐项回落', () => {
    expect(loadExportLayout(memory())).toEqual(DEFAULT_EXPORT_LAYOUT)
    expect(loadExportLayout(memory({ [EXPORT_LAYOUT_KEY]: '{oops' }))).toEqual(
      DEFAULT_EXPORT_LAYOUT,
    )
    expect(
      loadExportLayout(
        memory({
          [EXPORT_LAYOUT_KEY]: JSON.stringify({ region: 'content', background: 'neon', scale: 9 }),
        }),
      ),
    ).toEqual({ region: 'content', background: 'theme', scale: 2 })
  })

  it('保存后可原样读回', () => {
    const storage = memory()
    const layout = { region: 'selection', background: 'transparent', scale: 3 } as const
    expect(saveExportLayout(layout, storage)).toBe(true)
    expect(loadExportLayout(storage)).toEqual(layout)
  })

  it('默认设置换算后只带角标开关，与升级前的导出参数一致', () => {
    const input = {
      document: doc(shape('a', 0, 0)),
      selectedIds: [],
      includeAttributionBadges: true,
      board: BOARD,
    }
    expect(resolveExportOptions(DEFAULT_EXPORT_LAYOUT, input)).toEqual({
      includeAttributionBadges: true,
    })
  })

  it('仅选中但没有选中时按完整画板导出', () => {
    const layout = { ...DEFAULT_EXPORT_LAYOUT, region: 'selection' } as const
    expect(effectiveExportRegion(layout, false)).toBe('board')
    expect(effectiveExportRegion(layout, true)).toBe('selection')
    const options = resolveExportOptions(layout, {
      document: doc(shape('a', 0, 0)),
      selectedIds: [],
      includeAttributionBadges: false,
      board: BOARD,
    })
    expect(options.region).toBeUndefined()
    expect(options.onlyElementIds).toBeUndefined()
  })
})

describe('copyCanvasPngToClipboard（#294）', () => {
  it('浏览器不支持图片剪贴板时返回原因', async () => {
    const outcome = await copyCanvasPngToClipboard(buildSvg())
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.reason).toContain('不支持复制图片')
  })
})

it('扩张后保留负原点，极长画布降至 0.1x 以下', () => {
  const board = { x: -90000, y: -500, width: 100000, height: 1 }
  expect(computeExportRegion(doc(), 'content', [], board)?.region).toEqual(board)
  expect(pngDimensions(board.width, board.height, 3)).toMatchObject({ width: 8192, height: 1 })
})
it('选中的纵向连线长标签在取景范围内，孤立选择不包含它', () => {
  const d = doc(shape('a', 10, 100, 40), shape('b', 10, 400, 40), {
    ...connector('edge', 'a', 'b'),
    text: '超过节点宽度的连线标签',
  })
  const { region } = computeExportRegion(d, 'selection', ['a', 'b'], BOARD, 0)!
  expect(region.x).toBeLessThanOrEqual(30 - 70)
  expect(region.x + region.width).toBeGreaterThanOrEqual(30 + 70)
  expect(computeExportRegion(d, 'selection', ['a'], BOARD, 0)!.region.width).toBe(64)
})
it('换底只增强无底色的浅字，保留深色节点文字和原画布', () => {
  const svg = buildSvg()
  for (const id of ['a', 'b']) {
    const group = svg.querySelector('[data-element-id="' + id + '"]')!
    if (id === 'b') group.querySelector('rect')!.setAttribute('fill', '#111111')
    const label = document.createElement('div')
    label.dataset.role = 'element-label'
    label.style.color = '#ffffff'
    const obj = node('foreignObject')
    obj.append(label)
    group.append(obj)
  }
  const white = serializeCanvasSvg(svg, { background: 'white' })
  expect(white).toContain('rgb(30, 41, 59)')
  expect(white).toContain('rgb(255, 255, 255)')
  expect(serializeCanvasSvg(svg, { background: 'transparent' })).toContain('text-shadow')
  expect(serializeCanvasSvg(svg)).not.toContain('rgb(30, 41, 59)')
})
