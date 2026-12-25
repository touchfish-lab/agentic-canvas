/**
 * 画布结构健康体检规则引擎单元测试。
 */

import { describe, expect, it } from 'vitest'
import {
  createEmptyCanvasDocument,
  type CanvasDocument,
  type ConnectorElement,
  type ImageElement,
  type SceneElement,
  type ShapeElement,
} from '../../shared/element'
import { analyzeCanvasHealth } from '../insights/diagnostics'
import { inspectCanvasDocument } from '../insights/rule-engine'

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

  it('带 sceneId 的海报/时间线场景内部重叠背景图与卡片不触发误报', () => {
    const sceneId = 'scene-poster-1'
    const scene: SceneElement = {
      id: sceneId,
      type: 'scene',
      template: 'editorial-poster',
      title: '发布会海报',
      position: { x: 40, y: 40 },
      size: { width: 1000, height: 680 },
      style: {},
      spec: { title: '发布会海报' },
    }
    const backdrop: ImageElement = {
      id: 'poster-bg',
      type: 'image',
      sceneId,
      src: 'https://example.com/bg.jpg',
      position: { x: 40, y: 40 },
      size: { width: 1000, height: 680 },
      style: { fit: 'cover' },
    }
    const cardA: ShapeElement = {
      ...makeShape('card-a', '卡片 A', 80, 120, 260, 140),
      sceneId,
    }
    const cardB: ShapeElement = {
      ...makeShape('card-b', '卡片 B', 380, 120, 260, 140),
      sceneId,
    }
    const doc: CanvasDocument = {
      ...createEmptyCanvasDocument(),
      elements: {
        [scene.id]: scene,
        [backdrop.id]: backdrop,
        [cardA.id]: cardA,
        [cardB.id]: cardB,
      },
    }

    const report = analyzeCanvasHealth(doc)
    expect(report).toEqual({ issues: [], score: 100 })
  })

  it('检出双向互连环路与主轴逆序连线并返回与 inspectCanvasDocument 一致的问题集合', () => {
    const doc: CanvasDocument = {
      ...createEmptyCanvasDocument(),
      elements: {
        s1: makeShape('s1', '步骤甲', 100, 140),
        s2: makeShape('s2', '步骤乙', 340, 140),
        s3: makeShape('s3', '步骤丙', 580, 140),
        c1: makeConnector('c1', 's1', 's2'),
        c2: makeConnector('c2', 's2', 's3'),
        c3: makeConnector('c3', 's3', 's2'),
      },
    }

    const health = analyzeCanvasHealth(doc)
    const inspected = inspectCanvasDocument(doc)

    expect(health.issues.map((item) => item.kind)).toEqual(['hierarchy-disorder'])
    expect(health.score).toBe(inspected.score)
    expect(health.issues[0]?.elementIds).toEqual(expect.arrayContaining(['s2', 's3', 'c2', 'c3']))
  })

  it('检出显式锚点反向的连线并拉低健康评分', () => {
    const decision: ShapeElement = {
      ...makeShape('d1', '满足发布标准吗', 566, 1871, 242, 116),
      shapeKind: 'diamond',
    }
    const failBox = makeShape('r1', '未达标补齐差距', 693.5, 2043, 272, 46)
    const invertedEdge: ConnectorElement = {
      ...makeConnector('c-inv', 'd1', 'r1'),
      fromAnchor: 'right',
      toAnchor: 'left',
      text: '未达标',
    }
    const doc: CanvasDocument = {
      ...createEmptyCanvasDocument(),
      elements: { d1: decision, r1: failBox, 'c-inv': invertedEdge },
    }
    const report = analyzeCanvasHealth(doc)
    expect(report.score).toBeLessThan(100)
    expect(report.issues.some((issue) => issue.elementIds.includes('c-inv'))).toBe(true)
  })
})
