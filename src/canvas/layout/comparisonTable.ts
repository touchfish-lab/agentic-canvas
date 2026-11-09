/** comparison-table:多产品横评,一屏铺满的表格版式。 */

import type { CanvasElement, ShapeElement, TextElement } from '../../shared/element'
import type { ComparisonTableSpec, SceneLayout } from './types'
import { createId } from '../../shared/id'

const WIDTH = 1200
const HEIGHT = 800
const MARGIN = 48
const TABLE_TOP = 142
const HEADER_HEIGHT = 44
const TABLE_WIDTH = WIDTH - MARGIN * 2

function id(prefix: string): string {
  return createId(`scene-${prefix}`)
}

function text(
  x: number,
  y: number,
  width: number,
  height: number,
  content: string,
  style: TextElement['style'],
): TextElement {
  return {
    id: id('text'),
    type: 'text',
    position: { x, y },
    size: { width, height },
    text: content,
    style,
  }
}

function shape(
  x: number,
  y: number,
  width: number,
  height: number,
  content: string,
  style: ShapeElement['style'],
): ShapeElement {
  return {
    id: id('shape'),
    type: 'shape',
    shapeKind: 'rectangle',
    position: { x, y },
    size: { width, height },
    text: content,
    style,
  }
}

function columnWidths(count: number): number[] {
  const weights = Array.from({ length: count }, (_, index) => {
    if (count >= 6 && index === count - 1) return 2.7
    if (index === 0) return 1.15
    return 1.2
  })
  const sum = weights.reduce((total, weight) => total + weight, 0)
  return weights.map((weight) => Math.floor((TABLE_WIDTH * weight) / sum))
}

export function layoutComparisonTable(spec: ComparisonTableSpec): SceneLayout {
  const elements: CanvasElement[] = []

  elements.push(
    shape(MARGIN, 36, 8, 38, '', {
      fill: '#0f766e',
      stroke: '#0f766e',
      borderRadius: 4,
    }),
    text(MARGIN + 22, 34, WIDTH - MARGIN * 2 - 22, 44, spec.title, {
      fontSize: 30,
      fontWeight: 700,
      color: '#0f172a',
      textAlign: 'left',
    }),
  )
  if (spec.subtitle !== undefined) {
    elements.push(
      text(MARGIN + 22, 84, WIDTH - MARGIN * 2 - 22, 26, spec.subtitle, {
        fontSize: 14,
        color: '#64748b',
        textAlign: 'left',
      }),
    )
  }

  const widths = columnWidths(spec.columns.length)
  const rowCount = spec.rows.length
  const tableBottom = 716
  const availableRows = tableBottom - TABLE_TOP - HEADER_HEIGHT
  const rowHeight = Math.max(34, Math.floor(availableRows / rowCount))

  // 表头:深色底 + 白字
  let x = MARGIN
  spec.columns.forEach((column, index) => {
    const width = widths[index] ?? 0
    elements.push(
      shape(x, TABLE_TOP, width, HEADER_HEIGHT, column, {
        fill: '#1e293b',
        stroke: '#1e293b',
        strokeWidth: 1,
        borderRadius: 0,
        fontSize: 13,
        fontWeight: 700,
        color: '#ffffff',
        textAlign: index === 0 ? 'left' : 'center',
      }),
    )
    x += width
  })

  // 斑马纹行 + 单元格文字
  spec.rows.forEach((row, rowIndex) => {
    const y = TABLE_TOP + HEADER_HEIGHT + rowIndex * rowHeight
    elements.push(
      shape(MARGIN, y, TABLE_WIDTH, rowHeight, '', {
        fill: rowIndex % 2 === 0 ? '#ffffff' : '#f8fafc',
        stroke: '#e2e8f0',
        strokeWidth: 1,
        borderRadius: 0,
      }),
    )
    let cellX = MARGIN
    row.forEach((cell, cellIndex) => {
      const width = widths[cellIndex] ?? 0
      elements.push(
        text(cellX + 10, y + 5, Math.max(20, width - 20), rowHeight - 8, cell, {
          fontSize: cellIndex === 0 ? 13 : 12,
          fontWeight: cellIndex === 0 ? 700 : 400,
          color: cellIndex === 0 ? '#0f172a' : '#334155',
          textAlign: cellIndex === 0 ? 'left' : 'center',
        }),
      )
      cellX += width
    })
  })

  if (spec.note !== undefined) {
    elements.push(
      text(MARGIN + 2, 738, TABLE_WIDTH - 4, 24, spec.note, {
        fontSize: 11,
        color: '#94a3b8',
        textAlign: 'left',
      }),
    )
  }

  return { elements, width: WIDTH, height: HEIGHT }
}
