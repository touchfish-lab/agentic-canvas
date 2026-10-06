import { describe, expect, it } from 'vitest'
import {
  type CanvasDocument,
  type ConnectorElement,
  CURRENT_SCHEMA_VERSION,
  deserializeCanvasDocument,
  findConnectedConnectors,
  isConnectorElement,
  isShapeElement,
  isTextElement,
  serializeCanvasDocument,
  type ShapeElement,
  type TextElement,
} from '../element'

describe('画布数据模型定义与类型守卫 (任务 2.1)', () => {
  const textElem: TextElement = {
    id: 't-1',
    type: 'text',
    position: { x: 10, y: 20 },
    size: { width: 120, height: 30 },
    text: '示例文本',
    style: { fontSize: 16, color: '#111' },
  }

  const shapeElem: ShapeElement = {
    id: 's-1',
    type: 'shape',
    shapeKind: 'diamond',
    position: { x: 100, y: 100 },
    size: { width: 80, height: 80 },
    text: '判断节点',
    style: { fill: '#fff', stroke: '#000' },
  }

  const connElem: ConnectorElement = {
    id: 'c-1',
    type: 'connector',
    fromId: 't-1',
    toId: 's-1',
    fromAnchor: 'bottom',
    toAnchor: 'top',
    position: { x: 50, y: 50 },
    size: { width: 50, height: 50 },
    style: { stroke: '#666', strokeStyle: 'dashed' },
  }

  it('类型守卫准确识别 text, shape, connector 三类元素', () => {
    expect(isTextElement(textElem)).toBe(true)
    expect(isTextElement(shapeElem)).toBe(false)

    expect(isShapeElement(shapeElem)).toBe(true)
    expect(isShapeElement(connElem)).toBe(false)

    expect(isConnectorElement(connElem)).toBe(true)
    expect(isConnectorElement(textElem)).toBe(false)
  })

  it('connector 必须以元素 ID 引用两端 (任务 2.4, D8)', () => {
    expect(connElem.fromId).toBe('t-1')
    expect(connElem.toId).toBe('s-1')
    // connector 不包含绝对坐标端点 (x1, y1, x2, y2)
    expect((connElem as unknown as Record<string, unknown>).x1).toBeUndefined()
  })

  it('findConnectedConnectors 可检索引用了指定元素的所有连线', () => {
    const elements = {
      [textElem.id]: textElem,
      [shapeElem.id]: shapeElem,
      [connElem.id]: connElem,
    }
    const forText = findConnectedConnectors(elements, 't-1')
    expect(forText).toHaveLength(1)
    expect(forText[0]?.id).toBe('c-1')

    const forShape = findConnectedConnectors(elements, 's-1')
    expect(forShape).toHaveLength(1)
    expect(forShape[0]?.id).toBe('c-1')

    const forUnknown = findConnectedConnectors(elements, 'not-found')
    expect(forUnknown).toHaveLength(0)
  })
})

describe('CanvasDocument 序列化往返 (round-trip, spec)', () => {
  it('CanvasDocument 完整序列化为 JSON 并反序列化还原, 数据一致', () => {
    const doc: CanvasDocument = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      id: 'doc-123',
      title: '架构设计图',
      elements: {
        'node-1': {
          id: 'node-1',
          type: 'text',
          position: { x: 50, y: 60 },
          size: { width: 200, height: 40 },
          text: '系统输入',
          style: { fontSize: 14 },
        },
      },
      createdAt: 1759800000000,
      updatedAt: 1759800005000,
    }

    const serialized = serializeCanvasDocument(doc)
    const result = deserializeCanvasDocument(serialized)

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.document).toEqual(doc)
      expect(result.document.schemaVersion).toBe(CURRENT_SCHEMA_VERSION)
    }
  })
})

describe('schemaVersion 兼容性与损坏数据兜底 (spec)', () => {
  it('无法解析的非 JSON 字符串安全返回错误与兜底空文档, 禁止崩溃', () => {
    const broken = '{ bad-json '
    const res = deserializeCanvasDocument(broken)
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.error).toMatch(/JSON/)
      expect(res.fallbackDocument.elements).toEqual({})
      expect(res.fallbackDocument.schemaVersion).toBe(CURRENT_SCHEMA_VERSION)
    }
  })

  it('缺失 schemaVersion 字段返回明确错误', () => {
    const noVersion = JSON.stringify({ id: 'doc-x', elements: {} })
    const res = deserializeCanvasDocument(noVersion)
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.error).toMatch(/schemaVersion/)
    }
  })

  it('无法识别的高版本 schemaVersion 返回明确提示并以安全回退恢复, 画布保持可用', () => {
    const futureDoc = JSON.stringify({
      schemaVersion: CURRENT_SCHEMA_VERSION + 99,
      id: 'doc-future',
      elements: {},
    })
    const res = deserializeCanvasDocument(futureDoc)
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.error).toMatch(/高版本/)
      expect(res.fallbackDocument).toBeDefined()
    }
  })
})
