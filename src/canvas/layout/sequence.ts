import type {
  CanvasElement,
  ConnectorElement,
  ShapeElement,
  TextElement,
} from '../../shared/element'
import { createId } from '../../shared/id'
import { buildConnectorElement } from '../interactions/userTransactions'
import { estimateBlockHeight, estimateTextWidth } from './measure'
import type { SequenceSpec } from './types'

const margin = 40
export const sequenceRowHeight = 56

/** 用角色列上的小圆点承载真实连线端点，移动或撤销时沿用画布的锚点计算。 */
function pin(x: number, y: number): ShapeElement {
  return {
    id: createId('pin'),
    type: 'shape',
    shapeKind: 'circle',
    text: '',
    position: { x: x - 4, y: y - 4 },
    size: { width: 8, height: 8 },
    style: { strokeWidth: 1.5 },
  }
}

/** 按消息顺序保留独立行，追加时只取新增行和各列延长后的端点。 */
export function layoutSequence(spec: SequenceSpec, existingPitch?: number) {
  const { participants, messages } = spec
  const steps = messages.map(({ from, to, text, reply }, index) => ({
    from: participants.indexOf(from),
    to: participants.indexOf(to),
    label: String(index + 1) + '. ' + text,
    reply,
  }))
  // 给角色和每条消息的箭头留出边距，跨列消息可以共享多列宽度。
  const rowPitches = steps.map((step) =>
    Math.ceil((estimateTextWidth(step.label, 14) + 48) / Math.abs(step.to - step.from)),
  )
  // 首轮预留双位序号和约 18 个汉字；追加时沿用存量场景的实际列距。
  const pitch =
    existingPitch ??
    Math.max(336, ...participants.map((name) => estimateTextWidth(name, 16) + 64), ...rowPitches)
  const width = pitch * participants.length + margin * 2
  const columnX = (column: number) => margin + (column + 0.5) * pitch
  const titleWidth = width - margin * 2
  const titleHeight = Math.ceil(estimateBlockHeight(spec.title, titleWidth - 24, 24)) + 12
  const title: TextElement = {
    id: createId('title'),
    type: 'text',
    text: spec.title,
    position: { x: margin, y: margin },
    size: { width: titleWidth, height: titleHeight },
    style: { fontSize: 24, fontWeight: 700, textAlign: 'center' },
  }
  const top = margin + titleHeight + 24
  const start = top + 54
  const bottom = start + (messages.length + 1) * sequenceRowHeight
  const lanes = participants.map((name, i) => {
    const x = columnX(i)
    const head: ShapeElement = {
      id: createId('role'),
      type: 'shape',
      shapeKind: 'rectangle',
      text: name,
      position: { x: x - (pitch - 40) / 2, y: top },
      size: { width: pitch - 40, height: start - top },
      style: { fontSize: 15, fontWeight: 600 },
    }
    const tail = pin(x, bottom)
    const line: ConnectorElement = {
      ...buildConnectorElement(head, tail, 'bottom', 'top'),
      style: { strokeStyle: 'dashed', strokeWidth: 1, arrowEnd: false },
    }
    return { head, tail, line }
  })
  const rows = steps.map(({ from, to, label, reply }, i) => {
    const y = start + (i + 1) * sequenceRowHeight
    const source = pin(columnX(from), y)
    const target = pin(columnX(to), y)
    const arrow: ConnectorElement = {
      ...buildConnectorElement(
        source,
        target,
        from < to ? 'right' : 'left',
        from < to ? 'left' : 'right',
        label,
      ),
      style: { arrowEnd: true, strokeStyle: reply ? 'dashed' : 'solid' },
    }
    return [source, target, arrow]
  })
  const elements: CanvasElement[] = [
    title,
    ...lanes.flatMap(({ head, tail, line }) => [head, tail, line]),
    ...rows.flat(),
  ]
  return { width, height: bottom + margin, elements, lanes, rows, rowPitches }
}
