/** 甘特图：固定周网格与泳道共享列坐标，任务占用独立子行。 */

import { createId } from '../../shared/id'
import type { CanvasElement, ShapeElement, TextElement } from '../../shared/element'
import { estimateBlockHeight } from './measure'
import type { GanttLane, GanttSpec, GanttTask, SceneLayout } from './types'

const LEFT = 48
const TOP = 44
const LABEL_WIDTH = 184
const WEEK_WIDTH = 112
const LANE_MIN_HEIGHT = 96
const LANE_GAP = 10
const RIGHT = 48
const BOTTOM = 48

const lanePalette = [
  { fill: '#e8f2ff', stroke: '#7da9d8', text: '#244a73', accent: '#3976b9' },
  { fill: '#e8f5f1', stroke: '#75b5a2', text: '#24574b', accent: '#31856e' },
  { fill: '#f0edff', stroke: '#a69bdb', text: '#484078', accent: '#7163b7' },
  { fill: '#fff3e5', stroke: '#e1ad72', text: '#754b27', accent: '#b97835' },
  { fill: '#fcecf0', stroke: '#d99aaa', text: '#71394a', accent: '#b45c76' },
  { fill: '#e9f3f5', stroke: '#7eafb9', text: '#2b525b', accent: '#397b88' },
] as const

function makeId(prefix: string) {
  return createId('scene-gantt-' + prefix)
}

function text(
  x: number,
  y: number,
  width: number,
  height: number,
  value: string,
  style: TextElement['style'],
): TextElement {
  return {
    id: makeId('text'),
    type: 'text',
    position: { x, y },
    size: { width, height },
    text: value,
    style,
  }
}

function shape(
  x: number,
  y: number,
  width: number,
  height: number,
  value: string,
  style: ShapeElement['style'],
  shapeKind: ShapeElement['shapeKind'] = 'rectangle',
): ShapeElement {
  return {
    id: makeId('shape'),
    type: 'shape',
    shapeKind,
    position: { x, y },
    size: { width, height },
    text: value,
    style,
  }
}

function wrappedHeight(value: string, width: number, fontSize: number, min: number) {
  return Math.max(min, Math.ceil(estimateBlockHeight(value, width - 20, fontSize)) + 12)
}

/** 一次分配子行并记录最终标签尺寸，避免绘制和预排版按不同宽度换行。 */
function measureLane(lane: GanttLane) {
  const rows: {
    end: number
    height: number
    tasks: { task: GanttTask; width: number; labelHeight: number }[]
  }[] = []
  for (const task of [...lane.tasks].sort((a, b) => a.start - b.start || a.end - b.end)) {
    let row = rows.find((r) => r.end < task.start)
    if (!row) {
      row = { end: 0, height: 0, tasks: [] }
      rows.push(row)
    }
    const width = (task.milestone ? 1 : task.end - task.start + 1) * WEEK_WIDTH - 14
    const labelHeight = wrappedHeight(task.label, task.milestone ? width : width - 16, 13, 24)
    row.tasks.push({ task, width, labelHeight })
    row.height = Math.max(row.height, labelHeight + (task.milestone ? 30 : 12))
    row.end = task.end
  }
  const labelHeight = wrappedHeight(lane.label, LABEL_WIDTH - 42, 15, 24)
  const contentHeight = rows.reduce((sum, r) => sum + r.height + 12, 0) - 12
  return {
    rows,
    labelHeight,
    contentHeight,
    height: Math.max(LANE_MIN_HEIGHT, labelHeight + 24, contentHeight + 28),
  }
}

export function layoutGantt(spec: GanttSpec): SceneLayout {
  const weekStart = LEFT + LABEL_WIDTH
  const gridWidth = spec.weeks * WEEK_WIDTH
  const width = weekStart + gridWidth + RIGHT
  const lanes = spec.lanes.map(measureLane)
  const elements: CanvasElement[] = []
  const titleWidth = width - LEFT - RIGHT - 20
  const titleHeight = wrappedHeight(spec.title, titleWidth, 27, 42)
  const subHeight = spec.subtitle ? wrappedHeight(spec.subtitle, titleWidth, 15, 26) : 0
  const gridTop = TOP + titleHeight + subHeight + 10
  elements.push(
    shape(LEFT, TOP + 4, 5, titleHeight - 8, '', {
      fill: '#3976b9',
      stroke: '#3976b9',
      borderRadius: 3,
    }),
    text(LEFT + 20, TOP, titleWidth, titleHeight, spec.title, {
      fontSize: 27,
      fontWeight: 700,
      color: '#172b43',
      textAlign: 'left',
    }),
  )
  if (spec.subtitle)
    elements.push(
      text(LEFT + 20, TOP + titleHeight, titleWidth, subHeight, spec.subtitle, {
        fontSize: 15,
        color: '#52667e',
        textAlign: 'left',
      }),
    )
  elements.push(
    text(LEFT + 16, gridTop + 16, LABEL_WIDTH - 24, 26, '工作流', {
      fontSize: 14,
      fontWeight: 700,
      color: '#52667e',
      textAlign: 'left',
    }),
  )
  for (let week = 1; week <= spec.weeks; week++) {
    const x = weekStart + (week - 1) * WEEK_WIDTH
    elements.push(
      text(x + 7, gridTop + 16, WEEK_WIDTH - 14, 26, 'W' + String(week).padStart(2, '0'), {
        fontSize: 14,
        fontWeight: 700,
        color: '#42566d',
        textAlign: 'center',
      }),
    )
  }
  let laneY = gridTop + 54
  lanes.forEach(({ height, rows, labelHeight, contentHeight }, i) => {
    const colors = lanePalette[i % lanePalette.length]!
    elements.push(
      shape(LEFT, laneY, width - LEFT - RIGHT, height, '', {
        fill: i % 2 === 0 ? '#ffffff' : '#f7f9fc',
        stroke: '#dce5ee',
        strokeWidth: 1,
        borderRadius: 9,
      }),
      shape(LEFT + 12, laneY + (height - 30) / 2, 4, 30, '', {
        fill: colors.accent,
        stroke: colors.accent,
        borderRadius: 2,
      }),
      text(
        LEFT + 26,
        laneY + (height - labelHeight) / 2,
        LABEL_WIDTH - 42,
        labelHeight,
        spec.lanes[i]!.label,
        { fontSize: 15, fontWeight: 700, color: colors.text, textAlign: 'left' },
      ),
    )
    let top = laneY + (height - contentHeight) / 2
    for (const row of rows) {
      for (const { task, width, labelHeight } of row.tasks) {
        const x = weekStart + ((task.milestone ? task.end : task.start) - 1) * WEEK_WIDTH + 7
        const style = {
          fontSize: 13,
          fontWeight: 600,
          color: colors.text,
          textAlign: 'center' as const,
        }
        if (task.milestone) {
          const y = top + (row.height - labelHeight - 30) / 2
          elements.push(
            shape(
              weekStart + (task.end - 0.5) * WEEK_WIDTH - 11,
              y,
              22,
              22,
              '',
              { fill: colors.accent, stroke: '#ffffff', strokeWidth: 2 },
              'diamond',
            ),
            text(x, y + 30, width, labelHeight, task.label, style),
          )
        } else {
          elements.push(
            shape(x, top, width, row.height, '', {
              fill: colors.fill,
              stroke: colors.stroke,
              strokeWidth: 1.2,
              borderRadius: 7,
            }),
            text(
              x + 8,
              top + (row.height - labelHeight) / 2,
              width - 16,
              labelHeight,
              task.label,
              style,
            ),
          )
        }
      }
      top += row.height + 12
    }
    laneY += height + LANE_GAP
  })
  return { elements, width, height: laneY - LANE_GAP + BOTTOM }
}
