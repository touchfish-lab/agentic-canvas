/**
 * 画布导出与故障复现包单元测试：
 * 1. 验证 serializeCanvasSvg 清理瞬态叠加层并为 <foreignObject> 子节点补齐 XHTML xmlns；
 * 2. 验证 CanvasReproBundle 序列化、无损反序列化与异常结构拦截。
 */

import { describe, expect, it } from 'vitest'
import { parseCanvasReproBundle, serializeCanvasReproBundle, serializeCanvasSvg } from '../export'
import { createEmptyCanvasDocument } from '../../shared/element'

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
