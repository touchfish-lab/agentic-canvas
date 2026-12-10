/**
 * 三级语义缩放（issue #200）单元测试：
 * 1) 常量驱动的阈值、文本层级与字号补偿；
 * 2) scale 0.3 / 0.7 / 1.2 三档渲染差异与远景连线收敛；
 * 3) 远景状态导出恒定近景全文。
 */

import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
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
  lodDisplayText,
  lodLabelFontSize,
  resolveLod,
} from '../renderer/lod'
import { serializeCanvasSvg } from '../export'
import { createCanvasStore } from '../store'

afterEach(cleanup)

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

function seedStore(): ReturnType<typeof createCanvasStore> {
  const store = createCanvasStore()
  const elements: CanvasElement[] = [textElement(), shapeElement(), connectorElement()]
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
    expect(lodDisplayText(FULL_TEXT, 'mid')).toContain('架构总览\n第一步梳理模块边界')
    expect(lodDisplayText(FULL_TEXT, 'near')).toBe(FULL_TEXT)
  })

  it('远景字号按 1/scale 补偿并夹到上限', () => {
    expect(lodLabelFontSize(14, 0.3, 'far')).toBeGreaterThan(14)
    expect(lodLabelFontSize(14, 0.25, 'far')).toBe(LOD_FAR_FONT_SIZE_MAX)
    expect(lodLabelFontSize(14, 0.7, 'mid')).toBe(14)
    expect(lodLabelFontSize(14, 1.2, 'near')).toBe(14)
  })
})

describe('LOD 渲染与导出（#200）', () => {
  it('scale 0.3 / 0.7 / 1.2 三档文本与远景连线收敛', () => {
    const store = seedStore()
    const cases = [
      { lod: 'far' as const, scale: 0.3, expected: '架构总览' },
      { lod: 'mid' as const, scale: 0.7, expected: '架构总览\n第一步梳理模块边界' },
      { lod: 'near' as const, scale: 1.2, expected: FULL_TEXT },
    ]
    for (const item of cases) {
      const { container, unmount } = render(
        <CanvasView store={store} lod={item.lod} viewportScale={item.scale} />,
      )
      const labels = [...container.querySelectorAll('[data-role="element-label"]')]
      expect(labels).toHaveLength(2)
      expect(labels.every((node) => node.textContent?.startsWith(item.expected))).toBe(true)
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

  it('远景状态导出回填全文与近景字号、还原 foreignObject 几何', () => {
    const store = seedStore()
    let svg: SVGSVGElement | null = null
    const { container } = render(
      <CanvasView
        store={store}
        lod="far"
        viewportScale={0.3}
        svgRefCallback={(node) => {
          svg = node
        }}
      />,
    )
    expect(svg).not.toBeNull()
    const farLabel = container.querySelector('[data-role="element-label"]') as HTMLElement
    expect(farLabel.style.fontSize).not.toBe('')
    const content = serializeCanvasSvg(svg!)
    expect(content).toContain(FULL_TEXT)
    expect(content).not.toContain('data-lod-full-text')
    expect(content).not.toContain('data-lod-scale')
    expect(content).toContain('data-element-id="t1"')
    // 远景导出必须还原近景连线:标签组、标签文本与线宽
    expect(content).toContain('data-role="connector-label-group"')
    expect(content).toContain('审批通过')
    expect(content).toContain('stroke-width="3"')
    expect(content).not.toContain('data-lod-near-stroke-width')
    const nearSvg = (() => {
      let captured: SVGSVGElement | null = null
      const view = render(
        <CanvasView
          store={store}
          lod="near"
          viewportScale={1.2}
          svgRefCallback={(node) => {
            captured = node
          }}
        />,
      )
      const result = serializeCanvasSvg(captured!)
      view.unmount()
      return result
    })()
    expect(content).toBe(nearSvg)
  })
})
