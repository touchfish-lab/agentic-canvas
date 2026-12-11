/**
 * 画布导出与故障复现包单元测试：
 * 1. 验证 serializeCanvasSvg 清理瞬态叠加层并为 <foreignObject> 子节点补齐 XHTML xmlns；
 * 2. 验证 CanvasReproBundle 序列化、无损反序列化与异常结构拦截；
 * 3. issue #161：归因角标默认不导出、显式要求时保留且几何不变；四种导出统一返回成败结果，
 *    PNG 的各条失败分支不再静默。
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  exportCanvasAsJson,
  exportCanvasAsPng,
  exportCanvasAsSvg,
  exportCanvasReproBundle,
  parseCanvasReproBundle,
  serializeCanvasReproBundle,
  serializeCanvasSvg,
} from '../export'
import { createEmptyCanvasDocument } from '../../shared/element'

const SVG_NS = 'http://www.w3.org/2000/svg'

function svgNode<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attributes: Record<string, string> = {},
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag)
  for (const [name, value] of Object.entries(attributes)) {
    node.setAttribute(name, value)
  }
  return node
}

/**
 * 构造一张含背景、一条连线和两个节点的画布 SVG：
 * 三个元素都带归因角标分组（归因描边 + 「我 / AI」小标签），连线另带导出时应清理的透明热区。
 */
function buildCanvasSvg(): SVGSVGElement {
  const svg = svgNode('svg', { width: '1200', height: '800', viewBox: '0 0 1200 800' })
  svg.appendChild(
    svgNode('rect', {
      'data-role': 'canvas-background',
      x: '0',
      y: '0',
      width: '1200',
      height: '800',
      fill: '#14171c',
    }),
  )

  const badge = (kind: 'user' | 'agent', x: number, y: number) => {
    const group = svgNode('g', { 'data-role': 'attribution-badge', 'data-attribution': kind })
    group.appendChild(
      svgNode('rect', {
        x: String(x - 1.5),
        y: String(y - 1.5),
        width: '143',
        height: '83',
        rx: '9',
        fill: 'none',
        stroke: '#14b8a6',
        'stroke-width': '1.5',
      }),
    )
    group.appendChild(
      svgNode('rect', {
        x: String(x + 108),
        y: String(y - 9),
        width: '34',
        height: '16',
        rx: '8',
        fill: '#0f766e',
      }),
    )
    const label = svgNode('text', {
      x: String(x + 125),
      y: String(y + 2.5),
      'text-anchor': 'middle',
      'font-size': '9.5',
    })
    label.textContent = kind === 'user' ? '我' : 'AI'
    group.appendChild(label)
    return group
  }

  const node = (id: string, x: number, y: number, text: string, kind: 'user' | 'agent') => {
    const group = svgNode('g', {
      'data-element-id': id,
      'data-type': 'shape',
      'data-attribution': kind,
    })
    group.appendChild(
      svgNode('rect', {
        x: String(x),
        y: String(y),
        width: '140',
        height: '80',
        rx: '10',
        fill: '#ffffff',
      }),
    )
    const foreignObject = svgNode('foreignObject', {
      x: String(x + 10),
      y: String(y + 24),
      width: '120',
      height: '32',
    })
    const labelDiv = document.createElement('div')
    labelDiv.setAttribute('data-role', 'element-label')
    labelDiv.textContent = text
    foreignObject.appendChild(labelDiv)
    group.appendChild(foreignObject)
    group.appendChild(badge(kind, x, y))
    return group
  }

  const connector = svgNode('g', {
    'data-element-id': 'conn-1',
    'data-type': 'connector',
    'data-attribution': 'agent',
  })
  const hitPath = svgNode('path', {
    'data-role': 'connector-hit',
    d: 'M 180 120 L 260 120 L 260 260 L 340 260',
    fill: 'none',
    stroke: 'transparent',
    'stroke-width': '14',
  })
  const linePath = svgNode('path', {
    d: 'M 180 120 L 260 120 L 260 260 L 340 260',
    fill: 'none',
    stroke: '#8b5cf6',
    'stroke-width': '2',
  })
  connector.append(hitPath, linePath, badge('agent', 260 - 17, 260))
  const connectorsLayer = svgNode('g', { 'data-layer': 'connectors' })
  connectorsLayer.appendChild(connector)
  const nodesLayer = svgNode('g', { 'data-layer': 'nodes' })
  nodesLayer.append(
    node('user-node', 40, 80, '需求梳理', 'user'),
    node('agent-node', 340, 220, '核心鉴权服务', 'agent'),
  )

  svg.append(connectorsLayer, nodesLayer)
  return svg
}

/**
 * 角标分组内部只有矩形与文字、没有嵌套分组，可按开闭标签整体移除。
 * 这里直接比对序列化文本而不再解析回 DOM：jsdom 的 XMLSerializer 会为 foreignObject 内的
 * HTML 节点重复输出 xmlns 声明，导出文本在 jsdom 里解析不回来；真机上的可解析性由 E2E 覆盖。
 */
const ATTRIBUTION_BADGE_GROUP_PATTERN = /<g data-role="attribution-badge"[\s\S]*?<\/g>/g

/** 移除导出 SVG 文本里的全部归因角标分组，用于比对「除角标外逐字节一致」 */
function stripAttributionBadges(xml: string): string {
  return xml.replace(ATTRIBUTION_BADGE_GROUP_PATTERN, '')
}

/** 从一串开放属性里取出指定几何属性的值 */
function geometryAttributes(tagSource: string): string {
  return ['x', 'y', 'width', 'height', 'd']
    .map((name) => {
      const match = new RegExp(`\\s${name}="([^"]*)"`).exec(tagSource)
      return `${name}=${match?.[1] ?? ''}`
    })
    .join(' ')
}

/** 读取导出 SVG 文本中每个元素分组里的几何属性（图形、文字标签、连线路径的坐标与尺寸） */
function elementGeometry(xml: string): Record<string, string[]> {
  const result: Record<string, string[]> = {}
  const groupStarts = Array.from(xml.matchAll(/<g data-element-id="([^"]+)"/g))
  for (const [index, match] of groupStarts.entries()) {
    const start = (match.index ?? 0) + match[0].length
    const end = groupStarts[index + 1]?.index ?? xml.length
    result[match[1]!] = Array.from(
      xml.slice(start, end).matchAll(/<(rect|foreignObject|path|text|polygon|polyline)\b([^>]*)>/g),
    ).map((shape) => geometryAttributes(shape[2]!))
  }
  return result
}

/** 读取 Blob 的文本内容（jsdom 支持 FileReader） */
function readBlobText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('读取导出内容失败'))
    reader.readAsText(blob)
  })
}

interface DownloadRecord {
  readonly filename: string
  readonly href: string
}

/**
 * 替换浏览器侧的下载与图像能力：记录下载锚点的点击并截获导出文本；
 * PNG 流水线按参数返回 2D 上下文、触发图片加载成功或失败、决定 toDataURL 的行为。
 */
function stubBrowserExportCapabilities(options: {
  readonly context?: CanvasRenderingContext2D | null
  readonly imageFailsToDecode?: boolean
  readonly toDataURLThrows?: boolean
}): {
  downloads: DownloadRecord[]
  textBlobs: Blob[]
  imageSources: string[]
  canvasSizes: Array<[number, number]>
} {
  const downloads: DownloadRecord[] = []
  const textBlobs: Blob[] = []
  const imageSources: string[] = []
  const canvasSizes: Array<[number, number]> = []
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    downloads.push({ filename: this.download, href: this.href })
  })
  vi.spyOn(URL, 'createObjectURL').mockImplementation((object: Blob | MediaSource) => {
    textBlobs.push(object as Blob)
    return 'blob:mock-object-url'
  })
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)

  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
    this: HTMLCanvasElement,
  ) {
    canvasSizes.push([this.width, this.height])
    return (options.context ?? null) as CanvasRenderingContext2D | null
  })
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(() => {
    if (options.toDataURLThrows) throw new Error('canvas has been tainted by cross-origin data')
    return 'data:image/png;base64,UEdHLU1PQ0s='
  })

  class FakeImage {
    onload: null | (() => void) = null
    onerror: null | (() => void) = null
    private source = ''
    get src(): string {
      return this.source
    }
    set src(next: string) {
      this.source = next
      imageSources.push(next)
      queueMicrotask(() => {
        if (options.imageFailsToDecode) this.onerror?.()
        else this.onload?.()
      })
    }
  }
  vi.stubGlobal('Image', FakeImage)
  return { downloads, textBlobs, imageSources, canvasSizes }
}

/** 最小可用的 2D 上下文桩：记录每次 drawImage 的目标尺寸 */
function createFakeContext(): CanvasRenderingContext2D & { drawSizes: Array<[number, number]> } {
  const drawSizes: Array<[number, number]> = []
  const context = {
    fillStyle: '#000000',
    drawSizes,
    fillRect() {},
    drawImage(_image: unknown, _x: number, _y: number, width: number, height: number) {
      drawSizes.push([width, height])
    },
  }
  return context as unknown as CanvasRenderingContext2D & { drawSizes: Array<[number, number]> }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('画布导出与故障复现包（export.ts）', () => {
  it('serializeCanvasSvg 移除编辑态瞬态层并为 foreignObject 子元素补齐 XHTML 命名空间', () => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.setAttribute('width', '1200')
    svg.setAttribute('height', '800')

    const fo = document.createElementNS('http://www.w3.org/2000/svg', 'foreignObject')
    fo.setAttribute('x', '40')
    fo.setAttribute('y', '40')
    fo.setAttribute('width', '180')
    fo.setAttribute('height', '64')
    const labelDiv = document.createElement('div')
    labelDiv.setAttribute('data-role', 'element-label')
    labelDiv.textContent = '核心鉴权服务'
    fo.appendChild(labelDiv)
    svg.appendChild(fo)

    const selectionLayer = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    selectionLayer.setAttribute('data-layer', 'selection')
    svg.appendChild(selectionLayer)

    const xml = serializeCanvasSvg(svg)
    expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>')
    expect(xml).toContain('xmlns="http://www.w3.org/2000/svg"')
    expect(xml).toContain('xmlns="http://www.w3.org/1999/xhtml"')
    expect(xml).toContain('核心鉴权服务')
    expect(xml).not.toContain('data-layer="selection"')
  })

  it('serializeCanvasReproBundle 与 parseCanvasReproBundle 无损往返并拦截非法结构', () => {
    const doc = {
      ...createEmptyCanvasDocument(),
      title: '登录异常复现画布',
    }
    const serialized = serializeCanvasReproBundle({
      title: '登录异常复现画布',
      document: doc,
      transactions: [
        {
          id: 'tx-1',
          origin: 'user',
          actorId: 'user-local',
          episode: 'ep-1',
          hlc: { physical: 1700000000000, counter: 0 },
          operations: [],
        },
      ],
      selectedIds: [],
      sessionEvents: [{ kind: 'turn-started', turnId: 't1', input: '测试' }],
      exportedAt: '2026-11-18T07:30:00.000Z',
    })

    const parsed = parseCanvasReproBundle(serialized)
    expect(parsed.kind).toBe('agentic-canvas-repro')
    expect(parsed.version).toBe(1)
    expect(parsed.title).toBe('登录异常复现画布')
    expect(parsed.transactions).toHaveLength(1)
    expect(parsed.sessionEvents).toHaveLength(1)

    expect(() => parseCanvasReproBundle('not-json')).toThrow(/JSON 解析失败/)
    expect(() => parseCanvasReproBundle(JSON.stringify({ kind: 'wrong', version: 1 }))).toThrow(
      /不支持的故障复现包格式/,
    )
    expect(() =>
      parseCanvasReproBundle(
        JSON.stringify({
          kind: 'agentic-canvas-repro',
          version: 1,
          document: {},
          transactions: 'bad',
          selectedIds: [],
        }),
      ),
    ).toThrow(/transactions/)
  })
})

describe('导出内容默认移除归因角标（issue #161）', () => {
  it('默认序列化结果不含 attribution-badge，显式要求保留时包含', () => {
    const svg = buildCanvasSvg()
    // 前置：画布本身确实渲染了三个归因角标（两个节点 + 一条连线）
    expect(svg.querySelectorAll('[data-role="attribution-badge"]')).toHaveLength(3)

    const clean = serializeCanvasSvg(svg)
    expect(clean).not.toContain('data-role="attribution-badge"')
    // 元素分组上不可见的归因元数据保留不动，只移除看得见的角标分组
    expect(clean.match(/data-attribution="(user|agent)"/g)).toHaveLength(3)

    const withBadges = serializeCanvasSvg(svg, { includeAttributionBadges: true })
    expect(withBadges.match(/data-role="attribution-badge"/g)).toHaveLength(3)
    // 角标留在各自的元素分组内，与画布呈现一致
    for (const [elementId, kind] of [
      ['user-node', 'user'],
      ['agent-node', 'agent'],
      ['conn-1', 'agent'],
    ] as const) {
      expect(withBadges).toMatch(
        new RegExp(
          `<g data-element-id="${elementId}"[^>]*>(?:(?!</g>)[\\s\\S])*data-role="attribution-badge" data-attribution="${kind}"`,
        ),
      )
    }
  })

  it('移除角标不改变连线、图形与文字的几何位置：除角标外两种结果逐字节一致', () => {
    const svg = buildCanvasSvg()
    const clean = serializeCanvasSvg(svg)
    const withBadges = serializeCanvasSvg(svg, { includeAttributionBadges: true })

    // 把保留角标结果里的三个角标分组去掉后，与默认结果完全相同（唯一差异就是角标本身）
    expect(withBadges.match(ATTRIBUTION_BADGE_GROUP_PATTERN)).toHaveLength(3)
    expect(stripAttributionBadges(withBadges)).toBe(clean)

    // 元素分组、外框矩形、文字标签与连线主路径都还在，且坐标逐一等于原始画布值
    const geometry = elementGeometry(clean)
    expect(Object.keys(geometry)).toEqual(['conn-1', 'user-node', 'agent-node'])
    expect(geometry['conn-1']).toEqual([
      'x= y= width= height= d=M 180 120 L 260 120 L 260 260 L 340 260',
    ])
    expect(geometry['user-node']).toEqual([
      'x=40 y=80 width=140 height=80 d=',
      'x=50 y=104 width=120 height=32 d=',
    ])
    expect(geometry['agent-node']).toEqual([
      'x=340 y=220 width=140 height=80 d=',
      'x=350 y=244 width=120 height=32 d=',
    ])
    expect(clean).toContain('需求梳理')
    expect(clean).toContain('核心鉴权服务')
    expect(clean).toContain('xmlns="http://www.w3.org/1999/xhtml"')
    expect(clean).toContain('data-role="canvas-background"')
  })

  it('默认结果仍清理选框等瞬态层，保留角标时也照常清理', () => {
    const svg = buildCanvasSvg()
    const selectionLayer = svgNode('g', { 'data-layer': 'selection' })
    selectionLayer.appendChild(
      svgNode('rect', { 'data-role': 'resize-handle', x: '0', y: '0', width: '8', height: '8' }),
    )
    svg.appendChild(selectionLayer)

    for (const options of [{}, { includeAttributionBadges: true }]) {
      const xml = serializeCanvasSvg(svg, options)
      expect(xml).not.toContain('data-layer="selection"')
      expect(xml).not.toContain('data-role="resize-handle"')
      // 连线的透明热区属于命中辅助，不在导出结果里
      expect(xml).not.toContain('data-role="connector-hit"')
    }
    expect(serializeCanvasSvg(svg, { includeAttributionBadges: true })).toContain(
      'data-role="attribution-badge"',
    )
  })
})

describe('四种导出统一返回成败结果（issue #161）', () => {
  it('导出 SVG 成功：返回文件名与内容并触发同名下载，默认内容不含角标', async () => {
    const env = stubBrowserExportCapabilities({})
    const outcome = exportCanvasAsSvg(buildCanvasSvg(), '架构图/演示', {})

    expect(outcome.ok).toBe(true)
    if (!outcome.ok) throw new Error('预期导出成功')
    // 文件命名规则不变：非法字符替换为连字符
    expect(outcome.filename).toBe('架构图-演示.svg')
    expect(env.downloads.map((download) => download.filename)).toEqual(['架构图-演示.svg'])
    expect(await readBlobText(env.textBlobs[0]!)).toBe(outcome.content)
    expect(outcome.content).not.toContain('data-role="attribution-badge"')
    expect(outcome.content).toContain('data-element-id="user-node"')

    const withBadges = exportCanvasAsSvg(buildCanvasSvg(), '架构图/演示', {
      includeAttributionBadges: true,
    })
    expect(
      withBadges.ok && withBadges.content.match(/data-role="attribution-badge"/g),
    ).toHaveLength(3)
  })

  it('导出 JSON 与故障复现包成功时返回各自的文件名', () => {
    const env = stubBrowserExportCapabilities({})
    const document = { ...createEmptyCanvasDocument(), title: '登录异常复现画布' }

    const json = exportCanvasAsJson(document)
    expect(json.ok && json.filename).toBe('登录异常复现画布.json')
    expect(json.ok && JSON.parse(json.content).elements).toBeDefined()

    const repro = exportCanvasReproBundle({ document, transactions: [], selectedIds: [] })
    expect(repro.ok && repro.filename).toBe('登录异常复现画布.repro.json')
    expect(repro.ok && parseCanvasReproBundle(repro.content).kind).toBe('agentic-canvas-repro')

    expect(env.downloads.map((download) => download.filename)).toEqual([
      '登录异常复现画布.json',
      '登录异常复现画布.repro.json',
    ])
  })

  it('环境不支持文件下载时 SVG / JSON / 复现包都回报失败而不是假装成功', () => {
    stubBrowserExportCapabilities({})
    const original = Object.getOwnPropertyDescriptor(URL, 'createObjectURL')
    Object.defineProperty(URL, 'createObjectURL', {
      value: undefined,
      configurable: true,
      writable: true,
    })
    try {
      const document = { ...createEmptyCanvasDocument(), title: '登录异常复现画布' }
      const outcomes = [
        exportCanvasAsSvg(buildCanvasSvg(), '登录异常复现画布'),
        exportCanvasAsJson(document),
        exportCanvasReproBundle({ document, transactions: [], selectedIds: [] }),
      ]
      expect(outcomes.map((outcome) => outcome.ok)).toEqual([false, false, false])
      for (const outcome of outcomes) {
        expect(outcome.ok || outcome.reason).toBe('当前环境不支持文件下载')
      }
      expect(outcomes.map((outcome) => outcome.filename)).toEqual([
        '登录异常复现画布.svg',
        '登录异常复现画布.json',
        '登录异常复现画布.repro.json',
      ])
    } finally {
      if (original !== undefined) {
        Object.defineProperty(URL, 'createObjectURL', original)
      } else {
        Reflect.deleteProperty(URL, 'createObjectURL')
      }
    }
  })

  it('导出 PNG 成功：按 2 倍倍率绘制、触发同名下载，画布图像与 SVG 共用同一份序列化', async () => {
    const context = createFakeContext()
    const env = stubBrowserExportCapabilities({ context })
    const outcome = await exportCanvasAsPng(buildCanvasSvg(), '架构图/演示')

    expect(outcome.ok).toBe(true)
    if (!outcome.ok) throw new Error('预期导出成功')
    expect(outcome.filename).toBe('架构图-演示.png')
    expect(outcome.content).toBe('data:image/png;base64,UEdHLU1PQ0s=')
    expect(env.downloads).toEqual([
      { filename: '架构图-演示.png', href: 'data:image/png;base64,UEdHLU1PQ0s=' },
    ])
    // 画布尺寸 = 1200×800 的 2 倍，整图绘制
    expect(env.canvasSizes).toEqual([[2400, 1600]])
    expect(context.drawSizes).toEqual([[2400, 1600]])

    // 默认不含角标；打开后含
    expect(decodeURIComponent(env.imageSources[0]!)).not.toContain('data-role="attribution-badge"')
    await exportCanvasAsPng(buildCanvasSvg(), '架构图', {
      includeAttributionBadges: true,
      scale: 1,
    })
    expect(
      decodeURIComponent(env.imageSources[1]!).match(/data-role="attribution-badge"/g),
    ).toHaveLength(3)
    expect(env.canvasSizes[1]).toEqual([1200, 800])
  })

  it('PNG 失败分支返回原因且不产生下载：无图像画布 / 解码失败 / 编码抛错', async () => {
    // 1. 浏览器无法创建图像画布
    const noContext = stubBrowserExportCapabilities({ context: null })
    const first = await exportCanvasAsPng(buildCanvasSvg(), '演示')
    expect(first).toEqual({ ok: false, filename: '演示.png', reason: '浏览器无法创建图像画布' })
    expect(noContext.downloads).toEqual([])
    vi.restoreAllMocks()
    vi.unstubAllGlobals()

    // 2. 画布图像解码失败
    const decodeFailed = stubBrowserExportCapabilities({
      context: createFakeContext(),
      imageFailsToDecode: true,
    })
    const second = await exportCanvasAsPng(buildCanvasSvg(), '演示')
    expect(second).toEqual({ ok: false, filename: '演示.png', reason: '浏览器无法解码画布图像' })
    expect(decodeFailed.downloads).toEqual([])
    vi.restoreAllMocks()
    vi.unstubAllGlobals()

    // 3. 编码过程抛错：带上原始信息，不吞掉
    const tainted = stubBrowserExportCapabilities({
      context: createFakeContext(),
      toDataURLThrows: true,
    })
    const third = await exportCanvasAsPng(buildCanvasSvg(), '演示')
    expect(third).toEqual({
      ok: false,
      filename: '演示.png',
      reason: '生成图像时出错：canvas has been tainted by cross-origin data',
    })
    expect(tainted.downloads).toEqual([])
  })
})

describe('瞬态高亮叠加层导出净化（issue #195）', () => {
  it('按 CSSOM 回滚弱化属性，兼容 Chromium 省略默认 ease 的序列化，其它内联样式保留', () => {
    const svg = svgNode('svg', { width: '1200', height: '800' })
    const dimmed = svgNode('g', { 'data-element-id': 'a', 'data-transient-dimmed': 'true' })
    // 模拟真实 Blink/Chromium:React 经 CSSOM 写入后 transition 省略默认的 ease
    dimmed.style.opacity = '0.25'
    dimmed.style.transition = 'opacity 140ms'
    // 同一节点上的其它内联样式不属于瞬态弱化,导出时必须保留
    dimmed.style.fill = 'red'
    expect(dimmed.getAttribute('style')).not.toContain('ease')
    dimmed.appendChild(svgNode('rect', { x: '1', y: '2' }))
    const styled = svgNode('g', { 'data-element-id': 'b', style: 'filter: grayscale(1)' })
    styled.appendChild(svgNode('rect', { x: '3', y: '4' }))
    const overlay = svgNode('g', { 'data-layer': 'transient-highlight' })
    overlay.appendChild(svgNode('rect', { 'data-role': 'transient-highlight-ring' }))
    svg.append(dimmed, styled, overlay)

    const content = serializeCanvasSvg(svg)
    expect(content).not.toContain('data-layer="transient-highlight"')
    expect(content).not.toContain('data-role="transient-highlight-ring"')
    expect(content).not.toContain('data-transient-dimmed')
    expect(content).not.toContain('opacity: 0.25')
    expect(content).not.toContain('transition: opacity')
    expect(content).toContain('fill: red')
    expect(content).toContain('filter: grayscale(1)')
    expect(content.match(/data-element-id="[ab]"/g)).toHaveLength(2)
  })
})
