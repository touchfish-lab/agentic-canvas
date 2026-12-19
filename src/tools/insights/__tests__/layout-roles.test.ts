import { describe, expect, it } from 'vitest'
import { makeConnector, makeDoc, makeShape } from '../../__tests__/fixtures/health-regressions'
import { inspectCanvasDocument } from '../rule-engine'

describe('画布体检与实际布局一致', () => {
  const chain = [
    ...['创建订单', '审批', '付款', '发货'].map((label, i) =>
      makeShape(String(i), label, 100 + i * 230, 100),
    ),
    makeConnector('a', '0', '1'),
    makeConnector('b', '1', '2'),
  ]

  it.each([
    [true, false],
    [true, true],
    [false, false],
  ])('单向正序、双向或无向关系不误报逆序（起点 %s，终点 %s）', (arrowStart, arrowEnd) => {
    const link = { ...makeConnector('c', '3', '2'), style: { arrowStart, arrowEnd } }
    expect(inspectCanvasDocument(makeDoc([...chain, link])).findings).toEqual([])
  })

  it('起点箭头按可见方向定位逆序节点和连线', () => {
    const link = { ...makeConnector('c', '2', '3'), style: { arrowStart: true, arrowEnd: false } }
    const report = inspectCanvasDocument(makeDoc([...chain, link]))
    expect(report.findings).toMatchObject([
      { kind: 'hierarchy-disorder', elementIds: ['3', '2', 'c'], repairElementIds: ['3', '2'] },
    ])
  })

  it('紧凑的四张普通业务卡仍告警，同一几何布局有表头时免检', () => {
    const check = (labels: string[]) => {
      const cards = labels.map((text, i) =>
        makeShape(String(i), text, 100 + (i % 2) * 170, 100 + Math.floor(i / 2) * 90),
      )
      return inspectCanvasDocument(makeDoc(cards)).findings
    }
    expect(check(['创建订单', '审批', '付款', '发货'])).toMatchObject([
      { kind: 'isolated-node', elementIds: ['0', '1', '2', '3'] },
    ])
    expect(check(['阶段', '负责人', '付款', '小王'])).toEqual([])
    expect(check(['Phase', 'Owner', 'Pay', 'Pat'])).toEqual([])
    expect(check(['甲', '乙', '丙', '丁', '戊', '己'])).toEqual([])
  })

  it('自定义列名以统一表头样式识别，不吸收网格外的卡片', () => {
    const grid = ['星系', '直径', '银河系', '十万光年'].map((text, i) => ({
      ...makeShape(String(i), text, 100 + (i % 2) * 170, 100 + Math.floor(i / 2) * 90),
      style: i < 2 ? { fill: '#e2f3ef' } : {},
    }))
    const report = inspectCanvasDocument(makeDoc([...grid, makeShape('extra', '待办', 100, 400)]))
    expect(report.findings).toMatchObject([{ kind: 'isolated-node', elementIds: ['extra'] }])
  })
})
