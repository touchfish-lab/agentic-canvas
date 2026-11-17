/**
 * 画布结构健康体检规则引擎单元测试。
 */

import { describe, expect, it } from 'vitest'
import {
  createEmptyCanvasDocument,
  type CanvasDocument,
  type ConnectorElement,
  type ShapeElement,
} from '../../shared/element'
import { analyzeCanvasHealth } from '../insights/diagnostics'

function makeShape(
  id: string,
  text: string,
  x: number,
  y: number,
  width = 160,
  height = 80,
): ShapeElement {
  return {
    id,
    type: 'shape',
    shapeKind: 'rectangle',
    position: { x, y },
    size: { width, height },
    text,
    style: {
      fill: '#ffffff',
      stroke: '#334155',
      color: '#0f172a',
    },
  }
}

function makeConnector(id: string, fromId: string, toId: string): ConnectorElement {
  return {
    id,
    type: 'connector',
    fromId,
    toId,
    position: { x: 0, y: 0 },
    size: { width: 1, height: 1 },
    style: { stroke: '#475569' },
  }
}

describe('analyzeCanvasHealth', () => {
  it('结构连通且无重叠与空白图形时返回满分与空问题列表', () => {
    const doc: CanvasDocument = {
      ...createEmptyCanvasDocument(),
      elements: {
        s1: makeShape('s1', '客户端', 80, 120),
        s2: makeShape('s2', '接口网关', 340, 120),
        s3: makeShape('s3', '数据存储', 600, 120),
        c1: makeConnector('c1', 's1', 's2'),
        c2: makeConnector('c2', 's2', 's3'),
      },
    }

    const report = analyzeCanvasHealth(doc)
    expect(report).toEqual({ issues: [], score: 100 })
  })

  it('同时检出孤立节点、高度重叠、重复文本与空白图形四类问题', () => {
    const doc: CanvasDocument = {
      ...createEmptyCanvasDocument(),
      elements: {
        s1: makeShape('s1', '网关服务', 100, 100),
        s2: makeShape('s2', '网关服务', 120, 110),
        s3: makeShape('s3', '数据库', 520, 100),
        s4: makeShape('s4', '', 800, 100),
        c1: makeConnector('c1', 's1', 's3'),
      },
    }

    const report = analyzeCanvasHealth(doc)
    const kinds = new Set(report.issues.map((issue) => issue.kind))

    expect(kinds).toEqual(
      new Set(['isolated-node', 'overlapping-nodes', 'duplicate-text', 'empty-shape']),
    )
    expect(report.score).toBeLessThan(100)

    const isolated = report.issues.find((item) => item.kind === 'isolated-node')
    expect(isolated?.elementIds).toContain('s2')
    expect(isolated?.elementIds).toContain('s4')

    const overlapping = report.issues.find((item) => item.kind === 'overlapping-nodes')
    expect(overlapping?.elementIds).toEqual(expect.arrayContaining(['s1', 's2']))

    const duplicate = report.issues.find((item) => item.kind === 'duplicate-text')
    expect(duplicate?.elementIds).toEqual(expect.arrayContaining(['s1', 's2']))

    const empty = report.issues.find((item) => item.kind === 'empty-shape')
    expect(empty?.elementIds).toEqual(['s4'])
  })
})
