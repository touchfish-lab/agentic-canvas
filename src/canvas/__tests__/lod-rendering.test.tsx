/**
 * 三级语义缩放（issue #200）单元测试：
 * 1) 常量驱动的阈值、文本层级与字号补偿；
 * 2) 按视口缩放比例检查三档渲染差异与远景连线收敛；
 * 3) 远景状态导出恒定近景全文。
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import type {
  CanvasElement,
  TextElement,
  ShapeElement,
  ConnectorElement,
} from '../../shared/element'
import { createHlc, type AttributedTransaction } from '../../shared/transaction'
import { CanvasView } from '../renderer/CanvasView'
import {
  LOD_FAR_SCALE,
  LOD_NEAR_SCALE,
  LOD_FAR_FONT_SIZE_MAX,
  LOD_FAR_CONNECTOR_STROKE_WIDTH,
  LOD_SUMMARY_MAX_CHARS,
  lodDisplayText,
  lodLabelFontSize,
  lodLabelScale,
  lodTitle,
  resolveLod,
} from '../renderer/lod'
import { cubicBezierMidpoint } from '../renderer/connectorPath'
import { computeConnectorPathPoints } from '../../shared/geometry'
import { exportCanvasAsPng, serializeCanvasSvg } from '../export'
import { createCanvasStore } from '../store'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const FULL_TEXT = '架构总览\n第一步梳理模块边界。第二步确认协同协议与归因事务流。'

function textElement(): TextElement {
  return {
    id: 't1',
    type: 'text',
    position: { x: 100, y: 100 },
    size: { width: 200, height: 80 },
    text: FULL_TEXT,
    style: {},
  }
}

function shapeElement(): ShapeElement {
  return {
    id: 's1',
    type: 'shape',
    shapeKind: 'rectangle',
    position: { x: 400, y: 100 },
    size: { width: 140, height: 80 },
    text: FULL_TEXT,
    style: {},
  }
}

function connectorElement(): ConnectorElement {
  return {
    id: 'c1',
    type: 'connector',
    fromId: 't1',
    toId: 's1',
    position: { x: 0, y: 0 },
    size: { width: 0, height: 0 },
    text: '审批通过',
    style: { strokeWidth: 3, arrowEnd: true },
  }
}

function seedElements(elements: CanvasElement[]): ReturnType<typeof createCanvasStore> {
  const store = createCanvasStore()
  const tx: AttributedTransaction = {
    id: 'tx-lod',
    origin: 'agent',
    actorId: 'agent-test',
    episode: 'ep-lod',
    hlc: createHlc(1_000, 1),
    operations: elements.map((element) => ({ kind: 'create' as const, element })),
  }
  store.applyTransaction(tx)
  return store
}

function seedStore(): ReturnType<typeof createCanvasStore> {
  return seedElements([textElement(), shapeElement(), connectorElement()])
}

function alignedTextElement(id: string, x: number, align: 'left' | 'right'): TextElement {
  return {
    id,
    type: 'text',
    position: { x, y: 300 },
    size: { width: 200, height: 80 },
    text: FULL_TEXT,
    style: { textAlign: align },
  }
}

describe('LOD 常量驱动纯函数（#200）', () => {
  it('阈值边界与常量一致', () => {
    expect(resolveLod(LOD_FAR_SCALE - 0.01)).toBe('far')
    expect(resolveLod(LOD_FAR_SCALE)).toBe('mid')
    expect(resolveLod(LOD_NEAR_SCALE - 0.01)).toBe('mid')
    expect(resolveLod(LOD_NEAR_SCALE)).toBe('near')
    expect(resolveLod(2.5)).toBe('near')
    expect(resolveLod(Number.NaN)).toBe('near')
  })

  it('三档文本分别为标题首行 / 标题+摘要 / 全文', () => {
    expect(lodDisplayText(FULL_TEXT, 'far')).toBe('架构总览')
    expect(lodDisplayText('单行节点文案', 'mid')).toBe('单行节点文案')
    expect(lodDisplayText('版本 v2.5 发布\n下一步灰度。', 'mid')).toContain('版本 v2.5 发布')
    expect(lodDisplayText(FULL_TEXT, 'mid')).toBe('架构总览\n第一步梳理模块边界')
    expect(lodDisplayText(FULL_TEXT, 'near')).toBe(FULL_TEXT)
  })

  it('标题跳过前导空行，摘要不把空行误当正文', () => {
    expect(lodTitle('\n\n  架构总览  \n第一步。')).toBe('架构总览')
    expect(lodDisplayText('\n\n架构总览\n第一步梳理模块边界。', 'far')).toBe('架构总览')
    expect(lodDisplayText('\n\n架构总览\n第一步梳理模块边界。', 'mid')).toBe(
      '架构总览\n第一步梳理模块边界',
    )
  })

  it('三行以上逐行截断到摘要上限，不拆开非 BMP 字符或保留空行', () => {
    const limit = '𠮷'.repeat(LOD_SUMMARY_MAX_CHARS)
    const source = [limit + '甲', '', '第二行', limit + '乙', '第四行'].join('\n')
    expect(lodDisplayText(source, resolveLod(0.27))).toBe([limit, '第二行', limit].join('\n'))
    expect(lodDisplayText(source, resolveLod(0.5))).toBe(source)
  })

  it('远景字号按 1/scale 补偿并夹到上限', () => {
    expect(lodLabelFontSize(14, 0.2, 'far')).toBeGreaterThan(14)
    expect(lodLabelFontSize(14, 0.15, 'far')).toBe(LOD_FAR_FONT_SIZE_MAX)
    expect(lodLabelFontSize(14, 0.4, 'mid')).toBe(14)
    expect(lodLabelFontSize(14, 1.2, 'near')).toBe(14)
  })

  it('远景未封顶时，字号和标签尺寸共同按视口比例的倒数放大', () => {
    const base = 6
    const lod = resolveLod(0.2)
    const fontSize = lodLabelFontSize(base, 0.2, lod)
    expect(fontSize).toBe(30)
    expect(lodLabelScale(base, 0.2, lod)).toBe(fontSize / base)
  })

  it('大标题在远景不缩小，foreignObject 不压缩到原尺寸以下', () => {
    expect(lodLabelFontSize(88, 0.2, 'far')).toBe(88)
    expect(lodLabelScale(88, 0.2, 'far')).toBe(1)
    expect(lodLabelFontSize(34, 0.2, 'far')).toBe(34)
    expect(lodLabelScale(34, 0.2, 'far')).toBe(1)
    // 14px 在 20% 下已触及上限，标签放大倍数也受同一个上限约束。
    expect(lodLabelFontSize(14, 0.2, 'far')).toBe(LOD_FAR_FONT_SIZE_MAX)
    expect(lodLabelScale(14, 0.2, 'far')).toBeCloseTo(LOD_FAR_FONT_SIZE_MAX / 14, 5)
    expect(lodLabelScale(14, 0.2, 'far')).toBeGreaterThanOrEqual(1)
    // 48% 适配缩放保留在中景，不误触发远景连线隐藏与标题裁切
    expect(resolveLod(0.48)).toBe('mid')
  })

  it('远景约束在图形框内的标题字号按可用宽度封顶，避免 5 字短标题被撑爆截断', () => {
    const store = seedElements([
      {
        ...shapeElement(),
        id: 'req-node',
        position: { x: 100, y: 100 },
        size: { width: 148, height: 54 },
        text: '客户端请求',
      },
    ])
    const { container } = render(
      <CanvasView store={store} lod={resolveLod(0.2)} viewportScale={0.2} />,
    )
    const labelDiv = container.querySelector(
      '[data-element-id="req-node"] [data-role="element-label"]',
    ) as HTMLElement
    const fontSize = Number.parseFloat(labelDiv.style.fontSize)
    expect(fontSize).toBeGreaterThan(14)
    expect(fontSize * 5).toBeLessThanOrEqual(148 - 16)
  })
})

describe('LOD 渲染与导出（#200）', () => {
  it('远景小字号保留一位小数，外框按未舍入的倍率补偿', () => {
    const store = seedElements([
      { ...textElement(), size: { width: 210, height: 84 }, style: { fontSize: 6 } },
    ])
    for (const [scale, size, width] of [
      [0.2, '30px', 1050],
      [0.21, '28.6px', 1000],
    ] as const) {
      const { container, unmount } = render(
        <CanvasView store={store} lod={resolveLod(scale)} viewportScale={scale} />,
      )
      const box = container.querySelector('[data-element-id="t1"] foreignObject')
      const label = box?.querySelector<HTMLElement>('[data-role="element-label"]')
      expect(label?.style.fontSize).toBe(size)
      expect(Number(box?.getAttribute('width'))).toBeCloseTo(width, 8)
      unmount()
    }
  })

  it('scale 0.2 / 0.4 / 0.74 / 1.2 文本层级：74% 自动适配显示全文，40% 中景摘要，20% 远景标题', () => {
    expect(LOD_FAR_SCALE).toBe(0.22)
    expect(LOD_NEAR_SCALE).toBe(0.5)
    expect(resolveLod(0.74)).toBe('near')
    expect(resolveLod(0.4)).toBe('mid')
    expect(resolveLod(0.2)).toBe('far')
    const store = seedStore()
    const cases = [
      { lod: 'far' as const, scale: 0.2, expected: '架构总览' },
      { lod: 'mid' as const, scale: 0.4, expected: '架构总览\n第一步梳理模块边界' },
      { lod: 'near' as const, scale: 0.74, expected: FULL_TEXT },
      { lod: 'near' as const, scale: 1.2, expected: FULL_TEXT },
    ]
    for (const item of cases) {
      const lod = resolveLod(item.scale)
      expect(lod).toBe(item.lod)
      const { container, unmount } = render(
        <CanvasView store={store} lod={lod} viewportScale={item.scale} />,
      )
      const labels = [...container.querySelectorAll('[data-role="element-label"]')]
      expect(labels).toHaveLength(2)
      // 精确相等: 原有 startsWith 会被 FULL_TEXT 自身前缀蒙混过关
      expect(labels.map((node) => node.textContent)).toEqual([item.expected, item.expected])
      const line = container.querySelector('[data-element-id="c1"] [data-role="connector-line"]')
      if (item.lod === 'far') {
        expect(line?.getAttribute('stroke-width')).toBe(String(LOD_FAR_CONNECTOR_STROKE_WIDTH))
        expect(container.querySelector('[data-role="connector-label-group"]')).toBeNull()
      } else {
        expect(line?.getAttribute('stroke-width')).toBe('3')
        expect(container.querySelector('[data-role="connector-label"]')?.textContent).toBe(
          '审批通过',
        )
      }
      unmount()
    }
  })

  it('远景标签不接管指针事件，文本按真实尺寸保留命中层，图形标签约束在节点内', () => {
    const store = seedStore()
    const { container } = render(
      <CanvasView store={store} lod={resolveLod(0.2)} viewportScale={0.2} />,
    )

    const textForeignObject = container.querySelector(
      '[data-element-id="t1"] foreignObject',
    ) as SVGForeignObjectElement
    expect(textForeignObject.getAttribute('pointer-events')).toBe('none')
    // 放大后的文本标签会溢出原节点，必须由真实 element.size 的命中层承接点击/拖拽
    const textHit = container.querySelector(
      '[data-element-id="t1"] [data-role="lod-text-hit"]',
    ) as SVGRectElement
    expect(textHit).not.toBeNull()
    expect(textHit.getAttribute('x')).toBe('100')
    expect(textHit.getAttribute('y')).toBe('100')
    expect(textHit.getAttribute('width')).toBe('200')
    expect(textHit.getAttribute('height')).toBe('80')

    // 图形标签不得溢出底色块，单行省略且 foreignObject 保持原几何
    const shapeForeignObject = container.querySelector(
      '[data-element-id="s1"] foreignObject',
    ) as SVGForeignObjectElement
    expect(shapeForeignObject.getAttribute('pointer-events')).toBe('none')
    expect(Number(shapeForeignObject.getAttribute('width'))).toBe(132)
    expect(Number(shapeForeignObject.getAttribute('height'))).toBe(72)
    const shapeDivLabel = shapeForeignObject.querySelector('[data-role="element-label"]')
    expect(shapeDivLabel?.textContent).toBe('架构总览')
    const singleLine = shapeDivLabel?.querySelector('span') as HTMLElement
    expect(singleLine.style.whiteSpace).toBe('nowrap')
    expect(singleLine.style.textOverflow).toBe('ellipsis')
  })

  it('远景放大后的左/右对齐文本保持原对齐边，不横向跳移', () => {
    const store = seedElements([
      alignedTextElement('left', 100, 'left'),
      alignedTextElement('right', 500, 'right'),
    ])
    const { container } = render(
      <CanvasView store={store} lod={resolveLod(0.2)} viewportScale={0.2} />,
    )

    const left = container.querySelector(
      '[data-element-id="left"] foreignObject',
    ) as SVGForeignObjectElement
    const leftX = Number(left.getAttribute('x'))
    const leftWidth = Number(left.getAttribute('width'))
    expect(leftX).toBe(100)
    expect(leftWidth).toBeGreaterThan(200)

    const right = container.querySelector(
      '[data-element-id="right"] foreignObject',
    ) as SVGForeignObjectElement
    const rightX = Number(right.getAttribute('x'))
    const rightWidth = Number(right.getAttribute('width'))
    expect(rightX + rightWidth).toBeCloseTo(700, 6)
    expect(rightWidth).toBe(leftWidth)
    // 右对齐标签向左侧扩展，起点不再居中偏移
    expect(rightX).toBeLessThan(500)
  })

  function exportAt(store: ReturnType<typeof createCanvasStore>, scale: number): string {
    let svg: SVGSVGElement | null = null
    const view = render(
      <CanvasView
        store={store}
        lod={resolveLod(scale)}
        viewportScale={scale}
        svgRefCallback={(node) => {
          svg = node
        }}
      />,
    )
    const content = serializeCanvasSvg(svg!)
    view.unmount()
    return content
  }

  it('交叉连线导出保留避让后的标签落点，缩放不改变 SVG', () => {
    const cards = (
      [
        [0, 200],
        [640, 200],
        [320, 0],
        [320, 400],
      ] as const
    ).map(([x, y], i) => ({
      ...shapeElement(),
      id: 'n' + i,
      position: { x, y },
      text: '节点' + i,
    }))
    const store = seedElements([
      ...cards,
      { ...connectorElement(), id: 'h', fromId: 'n0', toId: 'n1', text: '需要审批' },
      { ...connectorElement(), id: 'v', fromId: 'n2', toId: 'n3', text: '再次校验' },
    ])
    const near = exportAt(store, 1)
    // jsdom 的 XMLSerializer 对显式命名空间会重复输出，实际 XML 解码在 Chromium 中验证。
    expect(near).toContain('需要审批')
    expect(near).toContain('再次校验')
    expect(exportAt(store, 0.2)).toBe(near)
    expect(exportAt(store, 0.25)).toBe(near)
  })

  it('短公式行内盒和旧文档的转义换行不影响三档 SVG 纯文本导出', () => {
    const text = '维度为 [seq_len, d_k] 的张量\\n计算 softmax(QKᵀ/√d_k)·V'
    const store = seedElements([{ ...shapeElement(), text }])
    const near = exportAt(store, 1)
    expect(near).toContain(text.replace('\\n', '\n'))
    expect(near).not.toContain('data-lod-full-text')
    expect(exportAt(store, 0.35)).toBe(near)
    expect(exportAt(store, 0.15)).toBe(near)
  })

  it('far / mid 导出均回填全文、还原近景连线并与近景导出逐字节一致', () => {
    const store = seedStore()
    const far = exportAt(store, 0.2)
    const mid = exportAt(store, 0.4)
    const near = exportAt(store, 1.2)

    for (const content of [far, mid]) {
      expect(content).toContain(FULL_TEXT)
      expect(content).not.toContain('data-lod-full-text')
      expect(content).not.toContain('data-lod-scale')
      expect(content).not.toContain('data-role="lod-text-hit"')
      expect(content).not.toContain('data-lod-near-x')
      expect(content).toContain('data-element-id="t1"')
      // 远景导出必须还原近景连线:标签组、标签文本与线宽
      expect(content).toContain('data-role="connector-label-group"')
      expect(content).toContain('审批通过')
      expect(content).toContain('stroke-width="3"')
      expect(content).not.toContain('data-lod-near-stroke-width')
      expect(content).toBe(near)
    }

    // 大标题在远景按原字号导出，不被远期补偿上限反向压缩
    const bigStore = seedElements([
      { ...textElement(), id: 'big', text: '海报大标题', style: { fontSize: 88 } },
      { ...shapeElement(), id: 'bigShape', text: '海报大标题', style: { fontSize: 88 } },
    ])
    const bigFar = exportAt(bigStore, 0.2)
    const bigNear = exportAt(bigStore, 1.2)
    expect(bigFar).toBe(bigNear)
  })

  it('远景 PNG 导出复用近景化序列化:全文、近景连线标签且无 LOD 元数据', async () => {
    const store = seedStore()
    let svg: SVGSVGElement | null = null
    render(
      <CanvasView
        store={store}
        lod={resolveLod(0.2)}
        viewportScale={0.2}
        svgRefCallback={(node) => {
          svg = node
        }}
      />,
    )
    expect(svg).not.toBeNull()

    const imageSources: string[] = []
    const downloads: string[] = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      downloads.push(this.download)
    })
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      fillStyle: '#ffffff',
      fillRect: () => undefined,
      drawImage: () => undefined,
    } as unknown as CanvasRenderingContext2D)
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,eA==')

    class FakeImage {
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      private source = ''
      get src(): string {
        return this.source
      }
      set src(value: string) {
        this.source = value
        imageSources.push(value)
        queueMicrotask(() => this.onload?.())
      }
    }
    vi.stubGlobal('Image', FakeImage)

    const outcome = await exportCanvasAsPng(svg!, 'LOD 远景画布')
    expect(outcome.ok).toBe(true)
    const serialized = decodeURIComponent(imageSources[0] ?? '')
    expect(serialized).toContain(FULL_TEXT)
    expect(serialized).not.toContain('data-lod-full-text')
    expect(serialized).not.toContain('data-lod-scale')
    expect(serialized).not.toContain('data-role="lod-text-hit"')
    expect(serialized).toContain('data-role="connector-label-group"')
    expect(serialized).toContain('审批通过')
    expect(downloads).toEqual(['LOD-远景画布.png'])
  })

  it('场景文字始终留在原框，自由文字仅在 22% 以下享受远景补偿 (#285、#321)', () => {
    const store = seedElements([
      {
        id: 'scene-demo',
        type: 'scene',
        template: 'product-mindmap',
        title: '参数卡',
        spec: { template: 'product-mindmap', title: '参数卡' },
        position: { x: 0, y: 0 },
        size: { width: 1200, height: 800 },
        style: {},
      },
      {
        id: 'scene-row',
        type: 'text',
        sceneId: 'scene-demo',
        position: { x: 680, y: 200 },
        size: { width: 150, height: 28 },
        text: '调用链路 · 业务参数',
        style: { fontSize: 13 },
      },
      {
        id: 'free-text',
        type: 'text',
        position: { x: 100, y: 200 },
        size: { width: 150, height: 28 },
        text: '独立自由标题',
        style: { fontSize: 13 },
      },
    ])
    const at = (scale: number) => (
      <CanvasView store={store} lod={resolveLod(scale)} viewportScale={scale} />
    )
    const { container, rerender } = render(at(0.2))
    const box = (id: string) =>
      container.querySelector<SVGForeignObjectElement>(`[data-element-id="${id}"] foreignObject`)!
    const expectOriginalSize = (id: string) => {
      expect(box(id).getAttribute('width')).toBe('150')
      expect(box(id).getAttribute('height')).toBe('28')
    }

    // 来回缩放同一画布，防止从远景回到中景后仍残留放大属性。
    for (const scale of [0.2, 0.22, 0.27, 0.5, 0.2]) {
      rerender(at(scale))
      expectOriginalSize('scene-row')
      if (scale === 0.2) {
        expect(resolveLod(scale)).toBe('far')
        expect(box('scene-row').getAttribute('data-lod-scale')).toBe('1')
        expect(Number(box('free-text').getAttribute('data-lod-scale'))).toBeGreaterThan(1)
        expect(Number(box('free-text').getAttribute('width'))).toBeGreaterThan(150)
      } else {
        expect(resolveLod(scale)).toBe(scale === 0.5 ? 'near' : 'mid')
        expectOriginalSize('free-text')
        for (const id of ['scene-row', 'free-text']) {
          expect(box(id).hasAttribute('data-lod-scale')).toBe(false)
          expect(box(id).hasAttribute('data-lod-near-width')).toBe(false)
        }
      }
    }
  })

  it('贝塞尔连线的主线、点击热区、选中框、高亮环、聚焦环与语境光圈路径一致，且 LOD_SUMMARY_MAX_CHARS 截断与多行中文字号可读', () => {
    // 1) LOD_SUMMARY_MAX_CHARS = 36 精确边界
    expect(LOD_SUMMARY_MAX_CHARS).toBe(36)
    const exactSummary = '甲'.repeat(LOD_SUMMARY_MAX_CHARS)
    const overSummary = '甲'.repeat(LOD_SUMMARY_MAX_CHARS + 5)
    expect(lodDisplayText(`标题\n${exactSummary}`, 'mid')).toBe(`标题\n${exactSummary}`)
    expect(lodDisplayText(`标题\n${overSummary}`, 'mid')).toBe(
      `标题\n${'甲'.repeat(LOD_SUMMARY_MAX_CHARS)}…`,
    )

    // 2) 多行中文卡片不因线性公式被过度缩至 9.5px
    const cnShape: ShapeElement = {
      ...shapeElement(),
      id: 'cn-shape',
      position: { x: 100, y: 100 },
      size: { width: 200, height: 80 },
      text: '中文'.repeat(20),
      style: { fontSize: 14 },
    }
    const targetShape: ShapeElement = {
      ...shapeElement(),
      id: 'target-shape',
      position: { x: 700, y: 420 },
      size: { width: 160, height: 60 },
      text: '目标节点',
      style: { fontSize: 14 },
    }
    const bezierConn: ConnectorElement = {
      id: 'bez-1',
      type: 'connector',
      fromId: 'cn-shape',
      toId: 'target-shape',
      fromAnchor: 'right',
      toAnchor: 'left',
      position: { x: 300, y: 140 },
      size: { width: 400, height: 310 },
      text: '曲线标签',
      style: { pathStyle: 'bezier', strokeWidth: 2 },
    }
    const store = seedElements([cnShape, targetShape, bezierConn])
    store.setSelection(['bez-1'])

    const { container, rerender } = render(
      <CanvasView
        store={store}
        lod="near"
        viewportScale={1}
        contextHaloIds={['bez-1']}
        showAttribution
      />,
    )

    // 多行中文 200×80 渲染字号保持可读（>= 12px）
    const cnLabel = container.querySelector(
      '[data-element-id="cn-shape"] [data-role="element-label"]',
    ) as HTMLElement
    expect(parseFloat(cnLabel.style.fontSize)).toBeGreaterThanOrEqual(12)

    // 主线、点击热区、选中叠加层与语境光圈共享同一条 C 贝塞尔路径
    const lineD = container
      .querySelector('[data-element-id="bez-1"] [data-role="connector-line"]')
      ?.getAttribute('d')
    const hitD = container
      .querySelector('[data-element-id="bez-1"] [data-role="connector-hit"]')
      ?.getAttribute('d')
    const selD = container
      .querySelector('[data-role="connector-selection-overlay"] path')
      ?.getAttribute('d')
    const haloD = container
      .querySelector('[data-role="context-halo"][data-halo-element-id="bez-1"]')
      ?.getAttribute('d')
    expect(lineD).toContain(' C ')
    expect(hitD).toBe(lineD)
    expect(selD).toBe(lineD)
    expect(haloD).toBe(lineD)

    // 取消选中后验证 highlight-ring 与 focus-ring 同样沿贝塞尔曲线渲染，且归因中点对齐贝塞尔 t=0.5
    act(() => {
      store.setSelection([])
      store.setHighlight(['bez-1'])
      store.setFocus('bez-1')
    })
    rerender(<CanvasView store={store} lod="near" viewportScale={1} />)
    const highlightD = container
      .querySelector('[data-element-id="bez-1"] [data-role="highlight-ring"]')
      ?.getAttribute('d')
    const focusD = container
      .querySelector('[data-element-id="bez-1"] [data-role="focus-ring"]')
      ?.getAttribute('d')
    expect(highlightD).toBe(lineD)
    expect(focusD).toBe(lineD)

    const pts = computeConnectorPathPoints(cnShape, targetShape, 'right', 'left')
    const expectedMid = cubicBezierMidpoint(pts[0]!, pts.at(-1)!, 'right', 'left')
    const labelGroup = container.querySelector(
      '[data-element-id="bez-1"] [data-role="connector-label-group"] text',
    )
    expect(Number(labelGroup?.getAttribute('x'))).toBeCloseTo(expectedMid.x, 2)
  })
})
it('后创建的不透明分区底框绘制在内部连线与卡片之前', () => {
  const store = seedElements([
    textElement(),
    shapeElement(),
    connectorElement(),
    {
      ...shapeElement(),
      id: 'frame',
      position: { x: 50, y: 30 },
      size: { width: 600, height: 200 },
      style: { fill: '#fff' },
    },
  ])
  const { container } = render(<CanvasView store={store} />)
  expect(
    [...container.querySelectorAll('g[data-element-id]')].map((g) =>
      g.getAttribute('data-element-id'),
    ),
  ).toEqual(['frame', 'c1', 's1', 't1'])
})

it('后加的不透明外框绘制在两个内框下方，同层保留原顺序，双击命中内框标题', () => {
  const frame = (id: string, x: number, y: number, width: number, height: number) => ({
    ...shapeElement(),
    id,
    text: id,
    position: { x, y },
    size: { width, height },
    style: { fill: '#fff' },
  })
  const store = seedElements([
    frame('inner', 120, 170, 300, 260),
    frame('card', 145, 230, 120, 60),
    frame('sibling', 450, 170, 360, 260),
    frame('peer', 475, 230, 120, 60),
    frame('outer', 100, 100, 730, 400),
  ])
  store.setSelection(['inner'])
  const edit = vi.fn()
  const { container } = render(<CanvasView store={store} onElementDoubleClick={edit} />)
  const frames = container.querySelectorAll('[data-layer="backgrounds"] [data-element-id]')
  expect([...frames].map((el) => el.getAttribute('data-element-id'))).toEqual([
    'outer',
    'inner',
    'sibling',
  ])
  const overlay = container.querySelector('[data-role="selection-overlay"]')!
  fireEvent.doubleClick(overlay, { clientX: 270, clientY: 190 })
  expect(edit).toHaveBeenCalledWith('inner')
})
