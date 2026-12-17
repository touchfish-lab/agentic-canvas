import { describe, expect, it } from 'vitest'
import { validateSceneLayout } from '../validate'
import { layoutGantt } from '../gantt'
import { ganttFixture } from './ganttFixture'
import type { ShapeElement, TextElement } from '../../../shared/element'

describe('layoutGantt', () => {
  it('七周五泳道共享统一列网格并满足结构化布局校验', () => {
    const layout = layoutGantt(ganttFixture)
    expect(validateSceneLayout(layout)).toEqual({ ok: true })

    const weekLabels = layout.elements.filter(
      (element): element is TextElement =>
        element.type === 'text' && /^W\d{2}$/u.test(element.text),
    )
    const laneLabels = layout.elements.filter(
      (element): element is TextElement =>
        element.type === 'text' && ganttFixture.lanes.some((lane) => lane.label === element.text),
    )
    expect(weekLabels).toHaveLength(7)
    expect(laneLabels).toHaveLength(5)

    const firstWeek = weekLabels[0]!
    const weekWidth = 112
    const weekStart = firstWeek.position.x - 7
    for (const lane of ganttFixture.lanes) {
      for (const task of lane.tasks) {
        const label = layout.elements.find(
          (element): element is TextElement =>
            element.type === 'text' && element.text === task.label,
        )!
        if (task.milestone) {
          const header = weekLabels[task.end - 1]!
          const expectedCenter = header.position.x + header.size.width / 2
          const marker = layout.elements.find(
            (element): element is ShapeElement =>
              element.type === 'shape' &&
              element.shapeKind === 'diamond' &&
              Math.abs(element.position.x + element.size.width / 2 - expectedCenter) <= 4 &&
              element.position.y + 30 === label.position.y,
          )!
          const markerCenter = marker.position.x + marker.size.width / 2
          expect(Math.abs(markerCenter - expectedCenter)).toBeLessThanOrEqual(4)
        } else {
          const bar = layout.elements.find(
            (element): element is ShapeElement =>
              element.type === 'shape' &&
              element.shapeKind === 'rectangle' &&
              element.position.y <= label.position.y &&
              element.position.y + element.size.height >= label.position.y + label.size.height &&
              Math.abs(element.position.x + 8 - label.position.x) < 0.01,
          )!
          const expectedLeft = weekStart + (task.start - 1) * weekWidth + 7
          const expectedRight = weekStart + task.end * weekWidth - 7
          expect(bar.position.x).toBe(expectedLeft)
          expect(bar.position.x + bar.size.width).toBe(expectedRight)
        }
      }
    }
  })

  it('同泳道重叠任务自动分子行，长任务标签换行且无图形碰撞', () => {
    const layout = layoutGantt({
      ...ganttFixture,
      lanes: [
        {
          label: '关键交付工作流',
          tasks: [
            { label: '跨多个团队的长周期任务标签应在任务条内部优雅换行', start: 1, end: 2 },
            { label: '并行开发', start: 2, end: 3 },
            { label: '阶段评审', start: 2, end: 2, milestone: true },
          ],
        },
      ],
    })
    expect(validateSceneLayout(layout)).toEqual({ ok: true })
    const longTaskLabel = layout.elements.find(
      (element): element is TextElement =>
        element.type === 'text' &&
        element.text === '跨多个团队的长周期任务标签应在任务条内部优雅换行',
    )!
    const parallelTaskLabel = layout.elements.find(
      (element): element is TextElement => element.type === 'text' && element.text === '并行开发',
    )!
    expect(
      Math.abs(longTaskLabel.position.y - parallelTaskLabel.position.y),
    ).toBeGreaterThanOrEqual(40)
    expect(longTaskLabel.style.fontSize).toBe(13)
    expect(longTaskLabel.size.height).toBeGreaterThan(28)
  })

  it('跨周里程碑与说明对齐结束周的列头', () => {
    const { elements } = layoutGantt({
      ...ganttFixture,
      lanes: [{ label: '上线', tasks: [{ label: '发布', start: 2, end: 3, milestone: true }] }],
    })
    const header = elements.find((el) => el.type === 'text' && el.text === 'W03')!
    const label = elements.find((el) => el.type === 'text' && el.text === '发布')!
    const marker = elements.find((el) => el.type === 'shape' && el.shapeKind === 'diamond')!
    expect(marker.position.y + 30).toBe(label.position.y)
    for (const el of [marker, label])
      expect(
        Math.abs(el.position.x + el.size.width / 2 - header.position.x - header.size.width / 2),
      ).toBeLessThanOrEqual(4)
  })

  it('宽图范围随周数增长，泳道底部和标题均留在安全边距内', () => {
    const layout = layoutGantt({ ...ganttFixture, weeks: 24 })
    expect(validateSceneLayout(layout)).toEqual({ ok: true })
    expect(layout.width).toBeGreaterThan(2900)
    expect(
      layout.elements.every((element) => element.position.x >= 24 && element.position.y >= 24),
    ).toBe(true)
  })
})
