/**
 * 模板画廊（issue #296）：
 * 模板不变量、画廊筛选 / 套用 / Esc，以及空画布入口。
 */

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createEmptyCanvasDocument, type CanvasElement } from '../../shared/element'
import { inspectCanvasDocument } from '../../tools/insights/rule-engine'
import { App } from '../App'
import { TEMPLATE_GALLERY, TEMPLATES, createTemplateElements, type TemplateId } from '../templates'
import { TemplateGalleryModal } from '../ui/TemplateGalleryModal'

const BOARD = { width: 1200, height: 800 }

function outline(elements: readonly CanvasElement[]): string[] {
  const byId = new Map(elements.map((element) => [element.id, element]))
  return elements.map((element) => {
    if (element.type === 'connector') {
      const from = byId.get(element.fromId)
      const to = byId.get(element.toId)
      const fromText = from !== undefined && 'text' in from ? from.text : ''
      const toText = to !== undefined && 'text' in to ? to.text : ''
      return `connector:${fromText}->${toText}`
    }
    const text = 'text' in element ? element.text : ''
    return `${element.type}:${element.position.x},${element.position.y},${element.size.width}x${element.size.height}:${text}`
  })
}

afterEach(() => {
  cleanup()
})

describe('模板数据不变量（#296）', () => {
  it('内联三项的文案和坐标保持不变', () => {
    expect(TEMPLATES.map((item) => item.id)).toEqual(['flow', 'architecture', 'mindmap'])
    expect(outline(createTemplateElements('flow'))).toEqual([
      'text:350,150,500x40:从一句话到一张流程图',
      'shape:180,300,180x84:用户指令',
      'shape:510,300,180x84:Agent 推理',
      'shape:840,300,180x84:画布更新',
      'connector:用户指令->Agent 推理',
      'connector:Agent 推理->画布更新',
    ])
    expect(outline(createTemplateElements('architecture'))).toEqual([
      'text:350,120,500x40:分层系统结构',
      'shape:350,210,500x70:交互层 · 画布 + Agent 面板',
      'shape:350,320,500x70:Runtime · 模型与上下文',
      'shape:350,430,500x70:Tool Registry · 校验与执行',
      'shape:350,540,500x70:Canvas Store · 事务与持久化',
      'connector:交互层 · 画布 + Agent 面板->Runtime · 模型与上下文',
      'connector:Runtime · 模型与上下文->Tool Registry · 校验与执行',
      'connector:Tool Registry · 校验与执行->Canvas Store · 事务与持久化',
    ])
    expect(outline(createTemplateElements('mindmap'))).toEqual([
      'shape:490,340,220x90:画布 Agent',
      'shape:180,170,180x80:感知画布',
      'shape:840,170,180x80:工具调用',
      'shape:180,500,180x80:撤销与日志',
      'shape:840,500,180x80:多人协同',
      'connector:画布 Agent->感知画布',
      'connector:画布 Agent->工具调用',
      'connector:画布 Agent->撤销与日志',
      'connector:画布 Agent->多人协同',
    ])
  })

  it('全部模板都落在画板内、连线有效，并且体检没有问题', () => {
    for (const entry of TEMPLATE_GALLERY) {
      const elements = createTemplateElements(entry.id)
      const ids = elements.map((element) => element.id)
      expect(new Set(ids).size, entry.id).toBe(ids.length)
      for (const element of elements) {
        expect(element.position.x, entry.id).toBeGreaterThanOrEqual(0)
        expect(element.position.y, entry.id).toBeGreaterThanOrEqual(0)
        expect(element.position.x + element.size.width, entry.id).toBeLessThanOrEqual(BOARD.width)
        expect(element.position.y + element.size.height, entry.id).toBeLessThanOrEqual(BOARD.height)
        if (element.type === 'connector') {
          expect(ids, entry.id).toContain(element.fromId)
          expect(ids, entry.id).toContain(element.toId)
        }
      }
      const document = {
        ...createEmptyCanvasDocument({ id: entry.id }),
        elements: Object.fromEntries(elements.map((element) => [element.id, element])),
      }
      const report = inspectCanvasDocument(document)
      expect(report.counts.findings, `${entry.id} ${report.summary}`).toBe(0)
    }
  })
})

describe('模板画廊弹窗（#296）', () => {
  it('筛选规划后只留下季度路线图，套用后关闭', () => {
    const onUseTemplate = vi.fn()
    const onClose = vi.fn()
    render(<TemplateGalleryModal onClose={onClose} onUseTemplate={onUseTemplate} />)
    const preview = screen.getByTestId('template-preview-roadmap')
    expect(preview).toHaveAttribute('viewBox', '52 28 1116 492')
    expect(preview.querySelectorAll('.template-thumb-shape')).toHaveLength(8)
    expect(preview.querySelectorAll('line')).toHaveLength(7)
    expect(preview.querySelectorAll('.template-thumb-text')).toHaveLength(1)
    fireEvent.click(screen.getByTestId('template-gallery-filter-planning'))
    expect(screen.getByTestId('template-gallery-card-roadmap')).toBeTruthy()
    expect(screen.queryByTestId('template-gallery-card-flow')).toBeNull()
    expect(screen.getByTestId('template-gallery-card-roadmap').textContent).toContain('个元素')
    fireEvent.click(screen.getByTestId('template-gallery-use-roadmap'))
    expect(onUseTemplate).toHaveBeenCalledWith('roadmap' satisfies TemplateId)
  })

  it('Escape 关闭，并把焦点还给入口按钮', () => {
    function Harness() {
      const [open, setOpen] = useState(false)
      return (
        <>
          <button type="button" data-testid="template-gallery-open" onClick={() => setOpen(true)}>
            更多模板…
          </button>
          {open && (
            <TemplateGalleryModal
              onClose={() => setOpen(false)}
              onUseTemplate={() => setOpen(false)}
              returnFocusTo={() =>
                document.querySelector<HTMLElement>('[data-testid="template-gallery-open"]')
              }
            />
          )}
        </>
      )
    }
    render(<Harness />)
    const opener = screen.getByTestId('template-gallery-open')
    fireEvent.click(opener)
    expect(screen.getByTestId('template-gallery')).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByTestId('template-gallery')).toBeNull()
    expect(document.activeElement).toBe(opener)
  })
})

describe('空画布入口（#296）', () => {
  it('更多模板可以套用季度路线图，并离开破冰卡', () => {
    render(<App autoSyncProviderSettings={false} />)
    expect(screen.getByTestId('template-flow')).toBeTruthy()
    fireEvent.click(screen.getByTestId('template-gallery-open'))
    fireEvent.click(screen.getByTestId('template-gallery-filter-planning'))
    fireEvent.click(screen.getByTestId('template-gallery-use-roadmap'))
    expect(screen.queryByTestId('template-gallery')).toBeNull()
    expect(screen.queryByTestId('command-bar-launcher')).toBeNull()
    const canvas = document.querySelector('.canvas-frame svg')!
    expect(canvas).toHaveTextContent('Q1 发现问题')
    expect(canvas).toHaveTextContent('Q4 正式铺开')
    expect(canvas.querySelectorAll('[data-element-id]')).toHaveLength(16)
  })
})
